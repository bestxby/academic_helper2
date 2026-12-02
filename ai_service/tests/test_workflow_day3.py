import json
from pathlib import Path

from fastapi.testclient import TestClient

from app.config import get_settings
from app.db import get_db, init_db
from app.deps import RequestContext
from app.main import create_app
from app.retrieval.clients import FakeEmbedder, NoopReranker
from app.sources.models import AcademicPaper
from app.workflow.llm import FakeLLMClient
from app.workflow.runner import execute_research_job


def _make_scripted_llm(reflect_queries: list[str] | None = None):
    analyst_calls = {"count": 0}
    reflect_prompts: list[str] = []

    def responder(system_prompt: str, user_prompt: str) -> str:
        if "科研调研规划专家" in system_prompt:
            return json.dumps(
                {
                    "sub_questions": [
                        "6G 网络智能运维中的自适应 RAG 主流技术路线有哪些？",
                        "不同方法在故障诊断准确率与延迟指标上的实验对比如何？",
                    ],
                    "search_queries": ["6G network adaptive RAG architecture"],
                },
                ensure_ascii=False,
            )
        if "证据分析专家" in system_prompt:
            analyst_calls["count"] += 1
            if analyst_calls["count"] == 1:
                # Deliberately leave sub_question 1 uncovered on round 0 to trigger Reflect
                return json.dumps(
                    {
                        "matrix_rows": [
                            {
                                "paper_title": "Adaptive RAG for 6G OAM",
                                "year": 2025,
                                "method": "Dynamic retrieval depth routing",
                                "dataset_or_scenario": "6G OAM",
                                "key_metrics": "未披露",
                                "limitations": "缺少实验延迟对比",
                                "evidence_ids": ["E01"],
                            }
                        ],
                        "candidate_claims": [
                            {
                                "claim_id": "C01",
                                "text": "Adaptive RAG routes retrieval depth in 6G OAM.",
                                "evidence_ids": ["E01"],
                                "sub_question_idx": 0,
                            }
                        ],
                        "missing_gaps": ["不同方法在故障诊断准确率与延迟指标上的实验对比如何？"],
                    },
                    ensure_ascii=False,
                )
            # Round 1 after Reflect fills both sub-questions
            return json.dumps(
                {
                    "matrix_rows": [
                        {
                            "paper_title": "Adaptive RAG for 6G OAM",
                            "year": 2025,
                            "method": "Dynamic retrieval depth routing",
                            "dataset_or_scenario": "6G OAM",
                            "key_metrics": "MRR 0.89, Latency 210ms",
                            "limitations": "Small testbed",
                            "evidence_ids": ["E01", "E02"],
                        }
                    ],
                    "candidate_claims": [
                        {
                            "claim_id": "C01",
                            "text": "Adaptive RAG routes retrieval depth in 6G OAM.",
                            "evidence_ids": ["E01"],
                            "sub_question_idx": 0,
                        },
                        {
                            "claim_id": "C02",
                            "text": "Hybrid BM25+dense fusion achieves 0.89 MRR at 210ms latency.",
                            "evidence_ids": ["E02"],
                            "sub_question_idx": 1,
                        },
                    ],
                    "missing_gaps": [],
                },
                ensure_ascii=False,
            )
        if "反思与补搜策略专家" in system_prompt:
            reflect_prompts.append(system_prompt)
            supp = (
                reflect_queries
                if reflect_queries is not None
                else ["6G fault diagnosis RAG benchmark accuracy latency"]
            )
            return json.dumps(
                {"reasoning": "补充实验指标与延迟评测证据", "supplementary_queries": supp},
                ensure_ascii=False,
            )
        if "学术事实核验专家" in system_prompt:
            return json.dumps(
                {
                    "verdict": "supported",
                    "scope_match": "direct",
                    "scope_quote": user_prompt.split(")\n", 1)[1].splitlines()[0][:40],
                    "confidence": 0.94,
                    "issue_type": None,
                    "rationale": "证据片段直接支持该论断。",
                    "suggested_revision": None,
                },
                ensure_ascii=False,
            )
        if "科研综述写作专家" in system_prompt:
            return (
                "## 1. 研究背景与问题界定\n"
                "面向 6G 网络智能运维，自适应 RAG 能够动态调整检索深度 [E01]。\n\n"
                "## 2. 主流技术路线梳理\n"
                "代表性工作结合混合检索与重排机制 [E01][E02]。\n\n"
                "## 3. 方法与实验对比分析\n"
                "在故障诊断基准上取得了 0.89 MRR 与 210ms 延迟 [E02]。\n\n"
                "## 4. 局限性与研究空白\n"
                "部分结论基于摘要级证据，仍需大规模现网验证 [E01]。"
            )
        return "{}"

    return FakeLLMClient(responder=responder), reflect_prompts


async def _create_queued_job(db_path: Path, query: str, mode: str = "deep", max_iter: int = 2):
    await init_db(db_path)
    async with get_db(db_path) as db:
        await db.execute(
            "INSERT INTO projects VALUES ('proj_1', 'u1', '6G Survey', '6G', 'now', 'now')"
        )
        await db.execute(
            """
            INSERT INTO jobs (
                job_id, project_id, owner_id, query, mode, year_from, year_to,
                budget_json, status, current_stage, created_at, updated_at
            )
            VALUES (
                'job_1', 'proj_1', 'u1', ?, ?, 2024, 2026,
                ?, 'queued', 'queued', 'now', 'now'
            )
            """,
            (
                query,
                mode,
                json.dumps({"max_iterations": max_iter, "max_pdfs": 0, "timeout_seconds": 60}),
            ),
        )
        await db.commit()


class _HighScoreReranker:
    async def rerank(self, query: str, documents: list[str], top_n: int | None = None):
        return [0.92 for _ in documents]


async def test_deep_research_real_reflect_loop_and_artifacts_api(tmp_path: Path, monkeypatch):
    db_path = tmp_path / "day3_reflect.db"
    cache_dir = tmp_path / "pdf_cache"
    settings = get_settings()
    monkeypatch.setattr(settings, "research_db_path", db_path)
    monkeypatch.setattr(settings, "pdf_cache_dir", cache_dir)
    await _create_queued_job(
        db_path, "面向 6G 网络智能运维的自适应 RAG 方法", mode="deep", max_iter=2
    )

    llm, reflect_prompts = _make_scripted_llm()
    search_calls: list[str] = []

    async def fake_search(q: str, max_results: int, year_from, year_to):
        search_calls.append(q)
        if "latency" in q.lower() or "benchmark" in q.lower():
            return (
                [
                    AcademicPaper(
                        title="Benchmarking 6G Fault Diagnosis RAG Accuracy and Latency",
                        authors=["Bob Li"],
                        year=2025,
                        venue="IEEE INFOCOM",
                        doi="10.1109/infocom.2025.002",
                        abstract=(
                            "Hybrid BM25 and dense fusion achieves 0.89 MRR at 210ms latency "
                            "on 6G network fault diagnosis benchmarks."
                        ),
                        source_url="https://doi.org/10.1109/infocom.2025.002",
                        source_kind="openalex",
                    )
                ],
                [],
            )
        return (
            [
                AcademicPaper(
                    title="Adaptive RAG for 6G OAM Networks",
                    authors=["Alice Zhang"],
                    year=2025,
                    venue="arXiv",
                    arxiv_id="2501.12345",
                    abstract=(
                        "We propose Adaptive RAG for 6G OAM networks with dynamic retrieval "
                        "depth routing to reduce hallucination."
                    ),
                    source_url="https://arxiv.org/abs/2501.12345",
                    source_kind="arxiv",
                )
            ],
            [],
        )

    async def unused_dl(url: str, cdir: Path, key: str) -> Path:
        raise RuntimeError("Should not download PDF when max_pdfs=0")

    async def fake_crossref(doi: str | None, title: str | None):
        if doi == "10.1109/infocom.2025.002":
            return AcademicPaper(
                title="Benchmarking 6G Fault Diagnosis RAG Accuracy and Latency",
                year=2025,
                doi=doi,
                source_kind="crossref",
            )
        return None

    final_state = await execute_research_job(
        "job_1",
        RequestContext(user_id="u1"),
        llm=llm,
        embedder=FakeEmbedder(dim=64),
        reranker=_HighScoreReranker(),
        search_online=fake_search,
        download_pdf_fn=unused_dl,
        crossref_lookup=fake_crossref,
        db_path=db_path,
        pdf_cache_dir=cache_dir,
    )

    # Reflect actually executed with its dedicated prompt and looped back to retriever
    assert len(reflect_prompts) == 1
    assert final_state["iteration"] == 1
    assert len(search_calls) == 2
    assert "## 参考资料（基于真实元数据生成）" in final_state["report_markdown"]
    assert "@article{ref1" in final_state["references_bibtex"]
    assert final_state["invalid_citations"] == []

    # Verify artifacts & isolation via FastAPI routes
    app = create_app()
    with TestClient(app) as client:
        art_res = client.get("/v2/research/jobs/job_1/artifacts", headers={"X-User-Id": "u1"})
        assert art_res.status_code == 200
        body = art_res.json()
        assert body["job"]["status"] == "finished"
        assert len(body["evidences"]) >= 2
        assert len(body["claims"]) >= 2
        assert len(body["traces"]) >= 6
        assert any(ev["type"] == "reflect.planned" for ev in body["events"])
        assert body["events"][-1]["type"] == "job.finished"

        # Alias route works too
        alias_res = client.get("/v2/jobs/job_1/artifacts", headers={"X-User-Id": "u1"})
        assert alias_res.status_code == 200

        # Cross-user denied
        denied = client.get("/v2/research/jobs/job_1/artifacts", headers={"X-User-Id": "u2"})
        assert denied.status_code == 404


async def test_duplicate_query_stop_guard(tmp_path: Path):
    db_path = tmp_path / "day3_dup.db"
    cache_dir = tmp_path / "pdf_cache"
    await _create_queued_job(db_path, "6G RAG", mode="deep", max_iter=2)

    # Reflect deliberately repeats the exact initial search query -> must stop immediately
    llm, _ = _make_scripted_llm(reflect_queries=["6G network adaptive RAG architecture"])

    async def fake_search(q: str, max_results: int, year_from, year_to):
        return (
            [
                AcademicPaper(
                    title="Adaptive RAG for 6G",
                    authors=["Alice"],
                    year=2025,
                    arxiv_id="2501.11111",
                    abstract="Adaptive RAG for 6G networks.",
                    source_kind="arxiv",
                )
            ],
            [],
        )

    async def unused_dl(url: str, cdir: Path, key: str) -> Path:
        raise RuntimeError("unused")

    async def fake_crossref(doi: str | None, title: str | None):
        if doi == "10.1109/infocom.2025.002":
            return AcademicPaper(
                title="Benchmarking 6G Fault Diagnosis RAG Accuracy and Latency",
                year=2025,
                doi=doi,
                source_kind="crossref",
            )
        return None

    final_state = await execute_research_job(
        "job_1",
        RequestContext(user_id="u1"),
        llm=llm,
        embedder=FakeEmbedder(dim=64),
        reranker=_HighScoreReranker(),
        search_online=fake_search,
        download_pdf_fn=unused_dl,
        crossref_lookup=fake_crossref,
        db_path=db_path,
        pdf_cache_dir=cache_dir,
    )
    assert final_state["stop_reason"] == "duplicate_query"
    assert final_state["iteration"] == 1


async def test_honest_abstention_on_empty_evidence(tmp_path: Path):
    db_path = tmp_path / "day3_abstain.db"
    cache_dir = tmp_path / "pdf_cache"
    await _create_queued_job(db_path, "Nonexistent Quantum Banana 99G", mode="fast", max_iter=0)
    llm, _ = _make_scripted_llm()

    async def empty_search(q: str, max_results: int, year_from, year_to):
        return [], ["arxiv: no results"]

    async def unused_dl(url: str, cdir: Path, key: str) -> Path:
        raise RuntimeError("unused")

    final_state = await execute_research_job(
        "job_1",
        RequestContext(user_id="u1"),
        llm=llm,
        embedder=FakeEmbedder(dim=64),
        reranker=NoopReranker(),
        search_online=empty_search,
        download_pdf_fn=unused_dl,
        db_path=db_path,
        pdf_cache_dir=cache_dir,
    )
    assert final_state["stop_reason"] == "no_evidence"
    assert "证据不足（已拒答）" in final_state["report_markdown"]
    assert final_state["citation_map"] == {}


async def test_cooperative_cancellation_stops_job(tmp_path: Path):
    db_path = tmp_path / "day3_cancel.db"
    cache_dir = tmp_path / "pdf_cache"
    await _create_queued_job(db_path, "6G RAG", mode="deep", max_iter=2)
    async with get_db(db_path) as db:
        await db.execute("UPDATE jobs SET cancel_requested = 1 WHERE job_id = 'job_1'")
        await db.commit()

    llm, _ = _make_scripted_llm()

    async def unused_search(q: str, max_results: int, year_from, year_to):
        raise AssertionError("Cancelled job should not run online search")

    async def unused_dl(url: str, cdir: Path, key: str) -> Path:
        raise AssertionError("unused")

    final_state = await execute_research_job(
        "job_1",
        RequestContext(user_id="u1"),
        llm=llm,
        embedder=FakeEmbedder(dim=64),
        reranker=NoopReranker(),
        search_online=unused_search,
        download_pdf_fn=unused_dl,
        db_path=db_path,
        pdf_cache_dir=cache_dir,
    )
    assert final_state["cancelled"] is True
    assert final_state["stop_reason"] == "user_cancelled"
