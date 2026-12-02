from pathlib import Path

import pymupdf
from fastapi.testclient import TestClient

from app.config import get_settings
from app.db import get_db, init_db
from app.main import create_app
from app.retrieval.clients import FakeEmbedder
from app.retrieval.indexer import ingest_paper
from app.retrieval.pdf_parser import parse_pdf
from app.retrieval.searcher import HybridSearcher
from app.retrieval.splitter import split_document
from app.retrieval.tokenizer import build_fts5_query
from app.routers.projects import get_embedder, get_reranker
from app.sources.academic import deduplicate_papers
from app.sources.models import AcademicPaper


def _build_sample_pdf(path: Path, scanned: bool = False) -> Path:
    doc = pymupdf.open()
    p1 = doc.new_page()
    if scanned:
        p1.insert_text((72, 72), "Scan", fontsize=11)
        doc.save(path)
        doc.close()
        return path

    p1.insert_text((72, 72), "1. Introduction", fontsize=16)
    p1.insert_text(
        (72, 110),
        (
            "Adaptive Retrieval-Augmented Generation for 6G OAM networks improves fault "
            "diagnosis accuracy by dynamically selecting retrieval depth and verifying claims."
        ),
        fontsize=11,
    )
    p1.insert_text(
        (72, 170),
        (
            "Conventional static RAG pipelines suffer from stale network telemetry and "
            "hallucinated KPI citations across multi-hop troubleshooting tasks."
        ),
        fontsize=11,
    )

    p2 = doc.new_page()
    p2.insert_text((72, 72), "2. Experimental Evaluation", fontsize=16)
    p2.insert_text(
        (72, 110),
        (
            "On the 6G TelecomBench dataset, hybrid BM25 and dense BGE-M3 fusion with "
            "reciprocal rank fusion boosts MRR from 0.61 to 0.89 and lowers hallucination."
        ),
        fontsize=11,
    )
    doc.save(path)
    doc.close()
    return path


def test_pymupdf_parsing_sections_offsets_and_scanned(tmp_path: Path):
    pdf_path = _build_sample_pdf(tmp_path / "sample.pdf")
    parsed = parse_pdf(pdf_path)

    assert parsed.page_count == 2
    assert parsed.is_scanned is False
    assert parsed.quality_warning is None
    assert len(parsed.sections) >= 2
    assert any("Introduction" in s.section for s in parsed.sections)
    assert any("Experimental Evaluation" in s.section for s in parsed.sections)

    chunks = split_document("pap_test", parsed, parent_max_chars=1200, child_max_chars=120)
    parents = {c.chunk_id: c for c in chunks if c.level == 0}
    children = [c for c in chunks if c.level == 1]
    assert len(parents) >= 2
    assert len(children) >= 2

    sec_map = {s.section: s for s in parsed.sections}
    for ch in children:
        sec_text = sec_map[ch.section].text
        assert sec_text[ch.char_start : ch.char_end] == ch.content
        parent = parents[ch.parent_id]
        local_s = ch.char_start - parent.char_start
        local_e = ch.char_end - parent.char_start
        assert parent.content[local_s:local_e] == ch.content
        assert ch.page_no in (1, 2)

    # Scanned PDF detection
    scanned_pdf = _build_sample_pdf(tmp_path / "scanned.pdf", scanned=True)
    scanned_parsed = parse_pdf(scanned_pdf)
    assert scanned_parsed.is_scanned is True
    assert scanned_parsed.quality_warning is not None


def test_deduplicate_papers_merges_arxiv_and_openalex():
    p_arxiv = AcademicPaper(
        title="Adaptive RAG for 6G Operations",
        authors=["Alice"],
        year=2025,
        venue="arXiv",
        arxiv_id="https://arxiv.org/abs/2501.01234v2",
        abstract="Short",
        pdf_url="https://arxiv.org/pdf/2501.01234.pdf",
        source_kind="arxiv",
    )
    p_oa = AcademicPaper(
        title="Adaptive RAG for 6G Operations",
        authors=["Alice", "Bob"],
        year=2025,
        venue="IEEE GLOBECOM",
        doi="https://doi.org/10.1109/GC.2025.001",
        arxiv_id="2501.01234",
        abstract="Much longer authoritative abstract from OpenAlex record.",
        citation_count=17,
        source_kind="openalex",
    )
    merged = deduplicate_papers([p_arxiv, p_oa])
    assert len(merged) == 1
    assert merged[0].arxiv_id == "2501.01234"
    assert merged[0].doi == "10.1109/gc.2025.001"
    assert merged[0].venue == "IEEE GLOBECOM"
    assert merged[0].pdf_url == "https://arxiv.org/pdf/2501.01234.pdf"
    assert merged[0].citation_count == 17


def test_fts5_query_sanitization():
    q = build_fts5_query("6G OAM: what is (RAG-based) diagnosis? OR NOT")
    assert q is not None
    assert "-" not in q
    assert ":" not in q
    assert "(" not in q


class _ReversingReranker:
    """Deliberately scores the last document highest to test Top-1 retrieval guard."""

    async def rerank(self, query: str, documents: list[str], top_n: int | None = None):
        n = len(documents)
        return [float(i) / max(n, 1) for i in range(n)]


class _FailingReranker:
    async def rerank(self, query: str, documents: list[str], top_n: int | None = None):
        return None


async def test_hybrid_search_rerank_guard_budget_and_isolation(tmp_path: Path):
    db_file = tmp_path / "hybrid.db"
    await init_db(db_file)
    embedder = FakeEmbedder(dim=64)
    pdf_path = _build_sample_pdf(tmp_path / "paper1.pdf")

    async with get_db(db_file) as db:
        await db.execute("INSERT INTO projects VALUES ('proj_a', 'user_1', '6G', '', 'now', 'now')")
        await db.execute(
            "INSERT INTO projects VALUES ('proj_b', 'user_2', 'Secret', '', 'now', 'now')"
        )
        await db.commit()

        res1 = await ingest_paper(
            db,
            project_id="proj_a",
            owner_id="user_1",
            paper=AcademicPaper(title="6G Adaptive RAG", year=2025, arxiv_id="2501.00001"),
            embedder=embedder,
            pdf_path=pdf_path,
        )
        assert res1.full_text_status == "full_text"
        assert res1.reused is False

        # Re-ingest same PDF -> reused
        res2 = await ingest_paper(
            db,
            project_id="proj_a",
            owner_id="user_1",
            paper=AcademicPaper(title="6G Adaptive RAG", year=2025, arxiv_id="2501.00001"),
            embedder=embedder,
            pdf_path=pdf_path,
        )
        assert res2.reused is True

        # Second paper for user_2
        await ingest_paper(
            db,
            project_id="proj_b",
            owner_id="user_2",
            paper=AcademicPaper(
                title="Confidential TelecomBench",
                abstract="6G TelecomBench secret evaluation numbers.",
                year=2025,
            ),
            embedder=embedder,
            pdf_path=None,
        )

        # User 1 searches proj_a with failing reranker -> graceful degradation
        searcher_fail = HybridSearcher(embedder=embedder, reranker=_FailingReranker())
        resp = await searcher_fail.search(
            db, query="TelecomBench MRR 0.89", project_id="proj_a", owner_id="user_1", top_k=3
        )
        assert len(resp.evidences) >= 1
        assert resp.rerank_degraded is True
        assert all(ev.paper_id == res1.paper_id for ev in resp.evidences)
        assert any(ev.page_no == 2 for ev in resp.evidences)

        # Top-1 guard with top_k=1 and reversing reranker
        searcher_guard = HybridSearcher(embedder=embedder, reranker=_ReversingReranker())
        baseline = await HybridSearcher(embedder=embedder, reranker=None).search(
            db, query="TelecomBench MRR 0.89", project_id="proj_a", owner_id="user_1", top_k=1
        )
        guarded = await searcher_guard.search(
            db, query="TelecomBench MRR 0.89", project_id="proj_a", owner_id="user_1", top_k=1
        )
        assert guarded.evidences[0].chunk_id == baseline.evidences[0].chunk_id

        # Cross-user isolation redline: user_1 cannot query proj_b
        isolated = await searcher_guard.search(
            db, query="Confidential TelecomBench", project_id="proj_b", owner_id="user_1"
        )
        assert isolated.evidences == []


async def test_fastapi_upload_and_search_routes(tmp_path: Path, monkeypatch):
    db_file = tmp_path / "api_day2.db"
    cache_dir = tmp_path / "pdf_cache"
    settings = get_settings()
    monkeypatch.setattr(settings, "research_db_path", db_file)
    monkeypatch.setattr(settings, "pdf_cache_dir", cache_dir)
    await init_db(db_file)

    pdf_path = _build_sample_pdf(tmp_path / "upload.pdf")
    app = create_app()
    fake_embedder = FakeEmbedder(dim=64)
    app.dependency_overrides[get_embedder] = lambda: fake_embedder
    app.dependency_overrides[get_reranker] = lambda: _FailingReranker()

    with TestClient(app) as client:
        p_res = client.post(
            "/v2/projects",
            headers={"X-User-Id": "u1"},
            json={"title": "6G Survey", "topic": "RAG"},
        )
        assert p_res.status_code == 201
        project_id = p_res.json()["project_id"]

        with pdf_path.open("rb") as fh:
            up_res = client.post(
                f"/v2/projects/{project_id}/papers",
                headers={"X-User-Id": "u1"},
                files={"file": ("upload.pdf", fh, "application/pdf")},
                data={"title": "6G Adaptive Paper", "year": "2025"},
            )
        assert up_res.status_code == 201
        assert up_res.json()["full_text_status"] == "full_text"
        assert up_res.json()["chunk_count"] >= 2

        s_res = client.post(
            f"/v2/projects/{project_id}/search",
            headers={"X-User-Id": "u1"},
            json={"query": "hybrid BM25 BGE-M3 MRR", "top_k": 5},
        )
        assert s_res.status_code == 200
        body = s_res.json()
        assert len(body["evidences"]) >= 1
        assert body["evidences"][0]["page_no"] in (1, 2)

        # Cross-user search rejected
        denied = client.post(
            f"/v2/projects/{project_id}/search",
            headers={"X-User-Id": "u2"},
            json={"query": "BM25"},
        )
        assert denied.status_code == 404

        fid = up_res.json()["paper_id"]
        file_url = f"/v2/projects/{project_id}/papers/{fid}/file"
        assert client.get(file_url, headers={"X-User-Id": "u1"}).content == pdf_path.read_bytes()
        assert client.get(file_url, headers={"X-User-Id": "u2"}).status_code == 404
        assert (
            client.get(
                file_url, params={"version": "absent"}, headers={"X-User-Id": "u1"}
            ).status_code
            == 404
        )
        own = {"X-User-Id": "u1"}
        reading = {
            "paper": {
                "title": "Example RAG study",
                "abstract": "Two retrieval strategies.",
                "arxiv_id": "2501.12345v1",
            },
            "status": "included",
        }
        read_url = f"/v2/projects/{project_id}/reading"
        first = client.post(read_url, headers=own, json=reading).json()["paper_id"]
        reading["paper"]["arxiv_id"] = "2501.12345v2"
        reading["status"] = "later"
        assert client.post(read_url, headers=own, json=reading).json()["paper_id"] == first
        assert client.post(read_url, headers={"X-User-Id": "u2"}, json=reading).status_code == 404
        scoped = client.post(
            f"/v2/projects/{project_id}/search",
            headers=own,
            json={"query": "retrieval strategies", "paper_ids": [first]},
        ).json()
        assert {e["paper_id"] for e in scoped["evidences"]} == {first}
        job = {
            "query": "比较检索策略",
            "auto_start": False,
            "project_id": project_id,
            "scope": {"sub_questions": ["Which metrics?"], "paper_ids": [first]},
        }
        assert client.post("/v2/research/jobs", headers=own, json=job).json()["budget"][
            "scope"
        ] == {**job["scope"], "project_only": False}
        job["scope"]["paper_ids"] = ["foreign"]
        assert client.post("/v2/research/jobs", headers=own, json=job).status_code == 404
