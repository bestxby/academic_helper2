from fastapi import APIRouter, Depends, HTTPException

from app.db import get_db
from app.deps import RequestContext, require_context

router = APIRouter(prefix="/v2/evidence", tags=["evidence"])


@router.get("/{evidence_id}")
async def get_evidence(evidence_id: str, ctx: RequestContext = Depends(require_context)):
    async with get_db() as db:
        cur = await db.execute(
            """
            SELECT e.evidence_id, e.job_id, e.paper_id, e.page_no, e.section,
                   e.char_start, e.char_end, e.quote, e.context,
                   e.retrieval_score, e.rerank_score, e.source_kind, e.verified_status,
                   p.title AS paper_title, p.authors_json, p.year AS paper_year,
                   p.venue, p.doi, p.arxiv_id, p.source_url, p.full_text_status
            FROM evidences e
            JOIN jobs j ON e.job_id = j.job_id
            LEFT JOIN papers p ON e.paper_id = p.paper_id
            WHERE e.evidence_id = ? AND j.owner_id = ?
            """,
            (evidence_id, ctx.user_id),
        )
        row = await cur.fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Evidence not found")
    return dict(row)
