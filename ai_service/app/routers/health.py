from datetime import UTC, datetime

from fastapi import APIRouter

from app.config import get_settings
from app.db import get_db

router = APIRouter(tags=["health"])


@router.get("/health")
async def health():
    settings = get_settings()
    async with get_db() as db:
        cursor = await db.execute("SELECT 1")
        await cursor.fetchone()
    return {
        "status": "ok",
        "service": "researchpilot-ai-service",
        "timestamp": datetime.now(UTC).isoformat(),
        "llm_model": settings.llm_model,
        "verifier_llm_model": settings.verifier_llm_model or settings.llm_model,
        "retrieval_mode": settings.retrieval_mode,
        "offline": settings.research_offline,
        "public_demo": settings.public_demo,
        "max_active_research_jobs": (
            settings.max_active_research_jobs if settings.public_demo else None
        ),
        "embedding_model": settings.embedding_model
        if settings.retrieval_mode == "hybrid"
        else None,
        "reranker_model": settings.reranker_model if settings.retrieval_mode == "hybrid" else None,
    }
