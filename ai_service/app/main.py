from contextlib import asynccontextmanager

from fastapi import FastAPI

from app.db import init_db
from app.routers import evidence, health, jobs, projects, research_tools


@asynccontextmanager
async def lifespan(app: FastAPI):
    await init_db()
    yield


def create_app() -> FastAPI:
    app = FastAPI(
        title="ResearchPilot AI Service",
        version="0.1.0",
        lifespan=lifespan,
    )
    app.include_router(health.router)
    app.include_router(projects.router)
    app.include_router(research_tools.router)
    app.include_router(jobs.router)
    app.include_router(jobs.artifacts_alias_router)
    app.include_router(evidence.router)
    return app


app = create_app()
