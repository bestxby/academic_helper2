import json
import sqlite3
from pathlib import Path

import pymupdf
from fastapi.testclient import TestClient

from app.config import get_settings
from app.main import create_app
from app.routers import research_tools
from app.sources.academic import lookup_crossref, search_academic_sources
from app.workflow.llm import FakeLLMClient


def test_project_reproduction_and_numbered_draft_sources(tmp_path: Path, monkeypatch):
    settings = get_settings()
    monkeypatch.setattr(settings, "research_db_path", tmp_path / "test.db")
    monkeypatch.setattr(settings, "pdf_cache_dir", tmp_path)
    monkeypatch.setattr(settings, "retrieval_mode", "sparse")
    seen = []

    def judge(system, user):
        seen.append(user)
        return '{"issues":[]}'

    monkeypatch.setattr(
        research_tools, "verifier_client_for", lambda _: FakeLLMClient(responder=judge)
    )
    with pymupdf.open() as pdf:
        for text in [
            "Introduction. We compare retrieval methods on a held-out dataset.",
            "Baseline BM25 reached 80% accuracy. Batch size was 16.",
            "The map shows the campus. Bandwidth scheduling reduced latency to 12 ms.",
            "We measured throughput on both links.",
            "Our receiver estimates SINR for each frame.",
            "Detection mAP was measured on the held-out images.",
        ]:
            pdf.new_page().insert_textbox(
                (44, 80, 480, 350),
                text
                + " We report the protocol and experimental settings for independent replication.",
            )
        binary = pdf.tobytes()
    with TestClient(create_app()) as client:
        own = {"X-User-Id": "author"}
        project = client.post("/v2/projects", headers=own, json={"title": "regression"}).json()[
            "project_id"
        ]
        url = "/v2/projects/" + project
        upload = client.post(
            url + "/papers",
            headers=own,
            files={"file": ("experiment.pdf", binary, "application/pdf")},
        ).json()
        paper = upload["paper_id"]
        meta = client.get(url + "/papers", headers=own).json()["papers"][0]
        version = meta["document_hash"]
        api = f"{url}/papers/{paper}/reproduction"
        # Simulate an extraction saved before communications metrics were indexed.
        previous = {
            "quote": "the protocol and experimental settings for independent replication.",
            "page_no": 2,
        }
        with sqlite3.connect(settings.research_db_path) as db:
            db.execute(
                "INSERT INTO reproduction VALUES (?,?,?)",
                (paper, version, json.dumps({"fields": {"compute": [previous]}})),
            )
        response = client.get(api, headers=own, params={"version": version})
        assert response.status_code == 200
        data = response.json()
        metric = data["fields"]["metric"][0]
        assert metric["page_no"] == 2 and "80% accuracy" in metric["quote"]
        measured = data["fields"]["metric"]
        assert [
            (s["page_no"], word in s["quote"])
            for s, word in zip(measured[1:], ["latency", "throughput", "SINR", "mAP"], strict=True)
        ] == [(3, True), (4, True), (5, True), (6, True)]
        assert not any("The map shows" in s["quote"] for s in measured)
        assert data["fields"]["code"] == []
        assert client.get(api, headers=own, params={"version": version}).json() == data
        assert client.get(api, headers=own, params={"version": "wrong"}).status_code == 404
        assert (
            client.get(api, headers={"X-User-Id": "other"}, params={"version": version}).status_code
            == 404
        )
        search = client.post(url + "/search", headers=own, json={"query": "BM25 accuracy"}).json()
        assert search["evidences"] and all(s["dense_score"] is None for s in search["evidences"])
        payload = {
            "text": "准确率为80\u202f％ [1]。准确率提高了99 %，全面超越所有基线 [1]。",
            "sources": [{"paper_id": paper, "version": version, **metric}],
        }
        review = client.post(url + "/review", headers=own, json=payload).json()
        assert {issue["risk"] for issue in review["issues"]} == {"无依据数据", "过强因果"}
        assert review["suggested"].startswith("准确率为80\u202f％ [1]。")
        assert "具体数值" in review["suggested"] and "该关系" in review["suggested"]
        assert review["suggested"].count("[1]") == 2
        assert "80% accuracy" in seen[0]
        payload["text"] = "准确率为0% [1]。"
        assert (
            client.post(url + "/review", headers=own, json=payload).json()["issues"][0]["risk"]
            == "无依据数据"
        )
        payload["sources"][0].update(previous)
        client.post(url + "/review", headers=own, json=payload).raise_for_status()
        assert previous["quote"] in seen[-1]
        payload["text"] = "准确率为99% [1]。"
        payload["sources"][0]["quote"] = "invented 99% accuracy"
        checked = client.post(url + "/review", headers=own, json=payload).json()
        assert checked["issues"] and "invented" not in seen[-1]
        assert (
            client.post(url + "/review", headers={"X-User-Id": "other"}, json=payload).status_code
            == 404
        )


def test_quantity_spacing_and_units():
    extract = research_tools.quantities
    assert extract("12 %、9ms") == extract("12%、9\u00a0ms")
    assert extract("12 ％") != extract("112%")
    assert extract("2%") != extract("1.2%")
    assert extract("+12%") != extract("-12%")
    assert extract("12 ms") != extract("12 倍")


async def test_private_sources_skip_external_services(monkeypatch):
    monkeypatch.setattr(get_settings(), "research_offline", True)
    assert await lookup_crossref(doi="10.1/example") is None
    papers, errors = await search_academic_sources("query")
    assert not papers and errors
