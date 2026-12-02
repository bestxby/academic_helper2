import json
from pathlib import Path

import pytest

from app.eval.report_html import render_comparison_html
from app.eval.runner import compare_runs, evaluate_group, load_eval_tasks
from app.retrieval.clients import FakeEmbedder
from app.sources.models import AcademicPaper
from app.workflow.llm import FakeLLMClient


class _GoodReranker:
    async def rerank(self, query: str, documents: list[str], top_n: int | None = None):
        return [0.91 for _ in documents]


def _make_eval_llm():
    def responder(system_prompt: str, user_prompt: str) -> str:
        if "科研调研规划专家" in system_prompt:
            return json.dumps(
                {"sub_questions": ["核心技术路线？"], "search_queries": ["6G adaptive RAG"]},
                ensure_ascii=False,
            )
        if "证据分析专家" in system_prompt:
            return json.dumps(
                {
                    "matrix_rows": [
                        {
                            "paper_title": "Adaptive RAG 6G",
                            "year": 2025,
                            "method": "Dynamic routing",
                            "dataset_or_scenario": "6G",
                            "key_metrics": "MRR 0.9",
                            "limitations": "Small",
                            "evidence_ids": ["E01"],
                        }
                    ],
                    "candidate_claims": [
                        {
                            "claim_id": "C01",
                            "text": "Adaptive RAG achieves 0.9 MRR.",
                            "evidence_ids": ["E01"],
                            "sub_question_idx": 0,
                        }
                    ],
                    "missing_gaps": [],
                },
                ensure_ascii=False,
            )
        if "学术事实核验专家" in system_prompt:
            return json.dumps(
                {
                    "verdict": "supported",
                    "scope_match": "direct",
                    "scope_quote": user_prompt.split(")\n", 1)[1].splitlines()[0][:40],
                    "confidence": 0.95,
                    "issue_type": None,
                    "rationale": "原文直接支持。",
                    "suggested_revision": None,
                },
                ensure_ascii=False,
            )
        if "科研综述写作专家" in system_prompt:
            return "## 1. 研究背景\n自适应 RAG 达到 0.9 MRR [E01]。"
        # B0 plain LLM
        return "这是一个普通未联网回答，声称存在某未验证论文。"

    return FakeLLMClient(responder=responder)


def test_benchmark_v1_file_valid():
    bench = Path(__file__).resolve().parents[1] / "eval_data" / "benchmark_v1.json"
    tasks = load_eval_tasks(bench)
    assert len(tasks) == 16
    assert any(not t.expected_should_answer for t in tasks)


async def test_outage_fallback_report_does_not_count_as_completed_evaluation(tmp_path: Path):
    data = tmp_path / "outage.json"
    data.write_text(
        json.dumps(
            [
                {
                    "task_id": "offline",
                    "query": "Is the test-only protocol documented?",
                    "category": "unanswerable",
                    "expected_should_answer": False,
                }
            ]
        ),
        encoding="utf-8",
    )

    def disconnected(*_):
        raise ConnectionError("primary inference offline")

    async def empty_search(*_):
        return [], []

    _, _, summary, details = await evaluate_group(
        group="B2_fixed_rag",
        eval_set_path=data,
        output_root=tmp_path / "runs",
        llm=FakeLLMClient(responder=disconnected),
        embedder=FakeEmbedder(dim=32),
        reranker=_GoodReranker(),
        search_online=empty_search,
    )
    assert summary.failure_count == 1 and summary.task_completion_rate == 0
    assert details[0].degraded and not details[0].abstention_correct


async def test_eval_groups_gates_and_html_report(tmp_path: Path):
    eval_file = tmp_path / "mini_bench.json"
    eval_file.write_text(
        json.dumps(
            [
                {
                    "task_id": "E1",
                    "query": "6G adaptive RAG",
                    "category": "comparison",
                    "expected_should_answer": True,
                },
                {
                    "task_id": "E2",
                    "query": "Quantum Banana 99G",
                    "category": "unanswerable",
                    "expected_should_answer": False,
                },
            ],
            ensure_ascii=False,
        ),
        encoding="utf-8",
    )

    async def mock_search(q: str, max_results: int, year_from, year_to):
        if "banana" in q.lower():
            return [], []
        return (
            [
                AcademicPaper(
                    title="Adaptive RAG 6G",
                    authors=["Alice"],
                    year=2025,
                    arxiv_id="2501.00010",
                    abstract="Adaptive RAG achieves 0.9 MRR in 6G OAM.",
                    source_kind="arxiv",
                )
            ],
            [],
        )

    async def mock_dl(url: str, cache: Path, key: str) -> Path:
        raise RuntimeError("unused")

    async def mock_crossref(doi: str | None, title: str | None):
        return None

    out_root = tmp_path / "runs"
    b0_dir, b0_man, b0_sum, _ = await evaluate_group(
        group="B0_plain_llm",
        eval_set_path=eval_file,
        output_root=out_root,
        llm=_make_eval_llm(),
        embedder=FakeEmbedder(dim=64),
        reranker=_GoodReranker(),
    )
    judge = _make_eval_llm()
    judge.model = "independent-judge"
    ours_dir, ours_man, ours_sum, _ = await evaluate_group(
        group="Ours_full",
        verifier_llm=judge,
        eval_set_path=eval_file,
        output_root=out_root,
        llm=_make_eval_llm(),
        embedder=FakeEmbedder(dim=64),
        reranker=_GoodReranker(),
        search_online=mock_search,
        download_pdf_fn=mock_dl,
        crossref_lookup=mock_crossref,
    )

    assert ours_man.verifier_model == judge.model
    assert any("学术事实核验专家" in system for system, _ in judge.calls)
    assert b0_man.eval_set_sha256 == ours_man.eval_set_sha256
    assert ours_sum.mean_citation_validity == 1.0
    assert ours_sum.mean_claim_support == 1.0
    assert ours_sum.abstention_accuracy >= b0_sum.abstention_accuracy

    cmp = compare_runs(b0_dir, ours_dir)
    assert cmp["accepted"] is True
    assert cmp["gates"]["at_least_one_improvement"] is True

    # Self-contained HTML report renders cleanly with embedded JSON
    html_path = render_comparison_html([b0_dir, ours_dir], tmp_path / "comparison.html")
    html_text = html_path.read_text(encoding="utf-8")
    assert "B0_plain_llm" in html_text
    assert "Ours_full" in html_text
    assert '<script id="report-data"' in html_text

    # Mutated eval_set_sha256 must fail compare_runs
    tampered = json.loads((ours_dir / "manifest.json").read_text("utf-8"))
    tampered["eval_set_sha256"] = "0" * 64
    (ours_dir / "manifest.json").write_text(json.dumps(tampered), encoding="utf-8")
    with pytest.raises(ValueError, match="eval_set_sha256"):
        compare_runs(b0_dir, ours_dir)
