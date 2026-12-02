from pathlib import Path

from fastapi.testclient import TestClient

from app.config import get_settings
from app.db import init_db
from app.main import create_app


async def test_health_and_project_job_isolation(tmp_path: Path, monkeypatch):
    db_file = tmp_path / "test_research_v2.db"
    settings = get_settings()
    monkeypatch.setattr(settings, "research_db_path", db_file)
    await init_db(db_file)

    app = create_app()
    with TestClient(app) as client:
        # Health
        res = client.get("/health")
        assert res.status_code == 200
        assert res.json()["status"] == "ok"

        # Missing user header rejected
        assert client.get("/v2/projects").status_code == 401

        # Create project & job for user-1
        p_res = client.post(
            "/v2/projects",
            headers={"X-User-Id": "user-1"},
            json={"title": "6G OAM", "topic": "Adaptive RAG for 6G"},
        )
        assert p_res.status_code == 201
        project_id = p_res.json()["project_id"]

        j_res = client.post(
            "/v2/research/jobs",
            headers={"X-User-Id": "user-1"},
            json={
                "project_id": project_id,
                "query": "6G adaptive RAG",
                "mode": "deep",
                "auto_start": False,
            },
        )
        assert j_res.status_code == 201
        job_id = j_res.json()["job_id"]

        # Cross-user access denied
        denied = client.get(
            f"/v2/research/jobs/{job_id}", headers={"X-User-Id": "user-2"}
        )
        assert denied.status_code == 404

        # Cancel by owner succeeds
        c_res = client.post(f"/v2/research/jobs/{job_id}/cancel", headers={"X-User-Id": "user-1"})
        assert c_res.status_code == 200
        assert c_res.json()["cancel_requested"] is True
