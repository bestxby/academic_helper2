import json

from app.evidence.verifier import run_two_layer_verification, verify_paper_metadata
from app.sources.models import AcademicPaper
from app.workflow.llm import FakeLLMClient


async def test_layer1_metadata_verification_distinguishes_network_error():
    async def mock_crossref(doi: str | None, title: str | None):
        if doi == "10.1109/valid.2025":
            return AcademicPaper(title="Valid 6G Paper", year=2025, doi=doi, source_kind="crossref")
        if doi == "10.1109/timeout.2025":
            raise TimeoutError("Crossref timed out")
        if title and "Matched Title" in title:
            return AcademicPaper(
                title="Matched Title Paper on Adaptive RAG",
                year=2025,
                doi="10.1000/matched",
                source_kind="crossref",
            )
        return None

    r_doi = await verify_paper_metadata(
        {"paper_id": "p1", "doi": "10.1109/valid.2025", "title": "Valid 6G Paper"},
        crossref_fn=mock_crossref,
    )
    assert r_doi["status"] == "verified_doi"

    r_arxiv = await verify_paper_metadata(
        {"paper_id": "p2", "arxiv_id": "2501.12345", "title": "ArXiv Paper"},
        crossref_fn=mock_crossref,
    )
    assert r_arxiv["status"] == "verified_arxiv"

    r_title = await verify_paper_metadata(
        {"paper_id": "p3", "title": "Matched Title Paper on Adaptive RAG", "year": 2025},
        crossref_fn=mock_crossref,
    )
    assert r_title["status"] == "verified_title_match"

    r_net = await verify_paper_metadata(
        {"paper_id": "p4", "doi": "10.1109/timeout.2025", "title": "Timeout Paper"},
        crossref_fn=mock_crossref,
    )
    assert r_net["status"] == "network_error"

    r_missing = await verify_paper_metadata(
        {"paper_id": "p5", "doi": "10.9999/fake.doi", "title": "Fake Paper"},
        crossref_fn=mock_crossref,
    )
    assert r_missing["status"] == "not_found"


async def test_layer2_claim_verifier_targeted_revision_and_invalid_citation_flag():
    def responder(system_prompt: str, user_prompt: str) -> str:
        if "[C01]" in user_prompt:
            return json.dumps(
                {
                    "verdict": "supported",
                    "scope_match": "direct",
                    "scope_quote": "Hybrid fusion achieves 0.89 MRR",
                    "confidence": 0.95,
                    "issue_type": None,
                    "rationale": "原文明确给出 MRR=0.89。",
                    "suggested_revision": None,
                },
                ensure_ascii=False,
            )
        if "[C02]" in user_prompt:
            return json.dumps(
                {
                    "verdict": "partial",
                    "confidence": 0.82,
                    "issue_type": "overclaim",
                    "rationale": "原文仅在仿真平台验证，不能推及所有商用 6G 现网。",
                    "suggested_revision": "该方法在 6G 仿真基准上降低了幻觉率。",
                },
                ensure_ascii=False,
            )
        return json.dumps(
            {
                "verdict": "refuted",
                "confidence": 0.91,
                "issue_type": "metric_mismatch",
                "rationale": "原文延迟为 210ms，而非 10ms。",
                "suggested_revision": "实测检索与重排延迟约为 210ms。",
            },
            ensure_ascii=False,
        )

    async def mock_crossref(doi: str | None, title: str | None):
        return AcademicPaper(title="6G Paper", year=2025, doi=doi, source_kind="crossref")

    report_in = (
        "## 3. 方法与实验对比分析\n"
        "混合检索将 MRR 提升至 0.89 [E01]。\n"
        "该方法在所有商用 6G 现网上都消除了幻觉 [E01]。\n"
        "此外有未核实文献称延迟仅 1ms [E99]。\n\n"
        "## 参考资料（基于真实元数据生成）\n"
        "1. Alice (2025). **6G Paper**."
    )

    out = await run_two_layer_verification(
        report_markdown=report_in,
        evidences=[
            {
                "evidence_id": "E01",
                "paper_id": "p1",
                "page_no": 2,
                "section": "Experiments",
                "char_start": 0,
                "char_end": 80,
                "quote": "Hybrid fusion achieves 0.89 MRR and 210ms latency on 6G simulation.",
                "context": "Hybrid fusion achieves 0.89 MRR and 210ms latency on 6G simulation.",
                "source_kind": "full_text",
                "paper_title": "6G Paper",
            }
        ],
        papers=[{"paper_id": "p1", "doi": "10.1109/ok.2025", "title": "6G Paper", "year": 2025}],
        candidate_claims=[
            {"claim_id": "C01", "text": "混合检索将 MRR 提升至 0.89。", "evidence_ids": ["E01"]},
            {
                "claim_id": "C02",
                "text": "该方法在所有商用 6G 现网上都消除了幻觉",
                "evidence_ids": ["E01"],
            },
            {"claim_id": "C03", "text": "实测延迟仅 10ms。", "evidence_ids": ["E01"]},
            {"claim_id": "C04", "text": "无引用论断。", "evidence_ids": []},
        ],
        invalid_citations=["E99"],
        llm=FakeLLMClient(responder=responder),
        crossref_fn=mock_crossref,
    )

    summary = out["verification_summary"]
    assert summary["citation_validity_rate"] == 1.0
    assert summary["supported_count"] == 1
    assert summary["partial_count"] == 1
    assert summary["refuted_count"] == 1
    # C04 (missing citation) + INV01 (invalid E99) -> 2 insufficient
    assert summary["insufficient_count"] == 2

    # Invalid citation [E99] MUST be flagged explicitly, never silently stripped
    assert "[E99（未核实引用）]" in out["report_markdown"]
    # Partial claim targeted downgrade revision applied
    assert "该方法在 6G 仿真基准上降低了幻觉率。（已按证据降级修正）" in out["report_markdown"]
    assert "## 论断与引用核验审计" in out["report_markdown"]
    assert out["evidences"][0]["verified_status"] == "verified_doi"
    assert out["evidences"][0]["quote_grounded"] is True


async def test_c03_e02_cross_scenario_and_same_setting():
    import asyncio

    from app.evidence.verifier import verify_single_claim

    passage = (
        "We evaluate 20 LoRA configurations on the official Kubernetes documentation benchmark."
    )
    evidence = {"E02": {"quote": passage, "source_kind": "abstract"}}
    # A deliberately overconfident response reproduces the original failure.
    llm = FakeLLMClient(
        responder=lambda *_: json.dumps(
            {
                "verdict": "supported",
                "scope_match": "direct",
                "scope_quote": passage,
                "confidence": 0.95,
                "rationale": "引文明确报告了这一实验。",
            }
        )
    )
    for sentence, expected in [
        ("In 6G network operations, LoRA improves the latency–accuracy trade-off.", "insufficient"),
        ("作者在 Kubernetes 文档问答基准上评估了 20 种 LoRA 配置。", "supported"),
    ]:
        result, _ = await verify_single_claim(
            {"claim_id": "C03", "text": sentence, "evidence_ids": ["E02"]},
            evidence,
            llm,
            asyncio.Semaphore(1),
        )
        assert result["verdict"] == expected
        if expected == "insufficient":
            assert result["revised_from"] == sentence
            assert result["text"] != sentence


async def test_verifier_normalizes_multiline_quote_and_preserves_markdown_tables():
    import asyncio

    from app.evidence.verifier import verify_single_claim

    multiline_passage = "We evaluate 20 LoRA\nconfigurations  on the Kubernetes benchmark."
    llm_quote = FakeLLMClient(
        responder=lambda *_: json.dumps(
            {
                "verdict": "supported",
                "scope_match": "direct",
                "scope_quote": "20 LoRA configurations on the Kubernetes benchmark.",
                "confidence": 0.94,
                "rationale": "原文直接验证了该配置。",
            },
            ensure_ascii=False,
        )
    )
    res_multiline, _ = await verify_single_claim(
        {
            "claim_id": "C01",
            "text": "在 Kubernetes 基准上评估了 20 种 LoRA 配置。",
            "evidence_ids": ["E01"],
        },
        {
            "E01": {
                "quote": multiline_passage,
                "context": multiline_passage,
                "source_kind": "full_text",
            }
        },
        llm_quote,
        asyncio.Semaphore(1),
    )
    assert res_multiline["verdict"] == "supported"

    async def mock_crossref(doi: str | None, title: str | None):
        return AcademicPaper(title="Bench Paper", year=2025, doi=doi, source_kind="crossref")

    def partial_responder(system_prompt: str, user_prompt: str) -> str:
        return json.dumps(
            {
                "verdict": "partial",
                "confidence": 0.8,
                "issue_type": "overclaim",
                "rationale": "仅在单个基准测试验证。",
                "suggested_revision": "该方法在单一基准上提升明显。",
            },
            ensure_ascii=False,
        )

    report_in = (
        "## 3. 实验对比 [E01]\n\n"
        "| 方法 | 指标 | 来源 |\n"
        "| --- | --- | --- |\n"
        "| Method A | 0.89 | [E01] |\n\n"
        "- 该方法在所有基准上取得突破 [E01]。\n\n"
        "## 参考资料（基于真实元数据生成）\n"
        "1. Bob (2025). **Bench Paper**."
    )
    out = await run_two_layer_verification(
        report_markdown=report_in,
        evidences=[
            {
                "evidence_id": "E01",
                "paper_id": "p1",
                "page_no": 3,
                "section": "Experiments",
                "char_start": 0,
                "char_end": 50,
                "quote": multiline_passage,
                "context": multiline_passage,
                "source_kind": "full_text",
                "paper_title": "Bench Paper",
            }
        ],
        papers=[{"paper_id": "p1", "doi": "10.1109/ok.2025", "title": "Bench Paper", "year": 2025}],
        candidate_claims=[
            {"claim_id": "C01", "text": "该方法在所有基准上取得突破", "evidence_ids": ["E01"]}
        ],
        invalid_citations=[],
        llm=FakeLLMClient(responder=partial_responder),
        crossref_fn=mock_crossref,
    )
    assert "## 3. 实验对比 [E01]" in out["report_markdown"]
    assert "| Method A | 0.89 | [E01] |" in out["report_markdown"]
    assert "- 该方法在单一基准上提升明显。（已按证据降级修正） [E01]" in out["report_markdown"]
