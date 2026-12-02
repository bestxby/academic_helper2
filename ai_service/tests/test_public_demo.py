import asyncio

import httpx

from app.config import get_settings
from app.db import get_db, init_db
from app.main import create_app
from app.routers.jobs import get_job_dispatcher


async def test_public_admission_is_atomic_and_releases_cancelled_jobs(tmp_path, monkeypatch):
    settings = get_settings()
    monkeypatch.setattr(settings, "research_db_path", tmp_path / "research.db")
    monkeypatch.setattr(settings, "public_demo", True)
    monkeypatch.setattr(settings, "max_active_research_jobs", 2)
    await init_db()

    app = create_app()
    contexts = {}

    def schedule(job_id, context):
        contexts[job_id] = context

    app.dependency_overrides[get_job_dispatcher] = lambda: schedule
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://local"
    ) as client:

        async def create(owner, **body):
            return await client.post(
                "/v2/research/jobs",
                headers={"X-User-Id": owner, "X-LLM-Base-Url": "http://localhost:43210"},
                json={"query": "Compare reproducible retrieval baselines", **body},
            )

        assert (await create("manual", auto_start=False)).status_code == 422
        responses = await asyncio.gather(*(create(owner) for owner in ("a", "b", "c")))
        assert sorted(response.status_code for response in responses) == [201, 201, 429]
        first = next(response.json() for response in responses if response.status_code == 201)
        assert first["budget"]["max_pdfs"] == 0
        assert contexts[first["job_id"]].llm_base_url is None
        repeated = await create(first["owner_id"])
        assert repeated.status_code == 429 and repeated.headers["Retry-After"] == "20"
        async with get_db() as db:
            assert (await (await db.execute("SELECT COUNT(*) FROM projects")).fetchone())[0] == 2

        cancelled = await client.post(
            f"/v2/research/jobs/{first['job_id']}/cancel",
            headers={"X-User-Id": first["owner_id"]},
        )
        assert cancelled.status_code == 200
        assert (await create("new")).status_code == 201
