import asyncio
import json
import uuid
from datetime import UTC, datetime

from fastapi import APIRouter, Depends, Header, HTTPException, Request
from sse_starlette import ServerSentEvent
from sse_starlette.sse import EventSourceResponse

from app.config import get_settings
from app.db import get_db
from app.deps import RequestContext, require_context
from app.models import JobCreate, JobOut
from app.workflow.graph import default_plan
from app.workflow.llm import OpenAILLMClient
from app.workflow.prompts import PLANNER_SYSTEM
from app.workflow.runner import schedule_research_job

router = APIRouter(prefix="/v2/research/jobs", tags=["jobs"])
artifacts_alias_router = APIRouter(prefix="/v2/jobs", tags=["jobs"])

TERMINAL_STATUSES = {"finished", "failed", "cancelled"}


def _now() -> str:
    return datetime.now(UTC).isoformat()


def _row_to_job(row) -> JobOut:
    data = dict(row)
    return JobOut(
        job_id=data["job_id"],
        project_id=data["project_id"],
        owner_id=data["owner_id"],
        query=data["query"],
        mode=data["mode"],
        year_from=data["year_from"],
        year_to=data["year_to"],
        budget=json.loads(data["budget_json"] or "{}"),
        status=data["status"],
        current_stage=data["current_stage"],
        stop_reason=data["stop_reason"],
        error_message=data["error_message"],
        cancel_requested=bool(data["cancel_requested"]),
        created_at=data["created_at"],
        updated_at=data["updated_at"],
        finished_at=data["finished_at"],
    )


async def append_job_event(
    job_id: str,
    event_type: str,
    stage: str,
    payload: dict | None = None,
) -> int:
    now = _now()
    async with get_db() as db:
        cur = await db.execute(
            """
            INSERT INTO job_events (job_id, event_type, stage, payload_json, created_at)
            VALUES (?, ?, ?, ?, ?)
            """,
            (job_id, event_type, stage, json.dumps(payload or {}, ensure_ascii=False), now),
        )
        await db.commit()
        return int(cur.lastrowid)


def get_job_dispatcher():
    return schedule_research_job


@router.get("", response_model=list[JobOut])
async def list_jobs(ctx: RequestContext = Depends(require_context)):
    async with get_db() as db:
        cur = await db.execute(
            """
            SELECT * FROM jobs
            WHERE owner_id = ?
            ORDER BY created_at DESC
            LIMIT 50
            """,
            (ctx.user_id,),
        )
        rows = await cur.fetchall()
    return [_row_to_job(r) for r in rows]


@router.post("/plan")
async def preview_plan(body: JobCreate, ctx: RequestContext = Depends(require_context)):
    llm = OpenAILLMClient(base_url=ctx.llm_base_url, api_key=ctx.llm_api_key, model=ctx.llm_model)
    try:
        data, _ = await llm.chat_json(
            PLANNER_SYSTEM, f"{body.query}\n年份 {body.year_from}–{body.year_to}", temperature=0.1
        )
        questions = [
            q.strip()[:500]
            for q in data.get("sub_questions", [])
            if isinstance(q, str) and q.strip()
        ][:5]
        if questions:
            return {"sub_questions": questions}
    except Exception:
        pass
    return {"sub_questions": default_plan(body.query)[0]}


@router.post("", response_model=JobOut, status_code=201)
async def create_job(
    body: JobCreate,
    ctx: RequestContext = Depends(require_context),
    dispatcher=Depends(get_job_dispatcher),
):
    now = _now()
    job_id = f"job_{uuid.uuid4().hex[:12]}"
    project_id = body.project_id
    settings = get_settings()
    budget = body.budget.model_dump()

    async with get_db() as db:
        if settings.public_demo:
            if not body.auto_start or dispatcher is None:
                raise HTTPException(422, "公网体验仅支持立即执行的任务。")
            budget["max_pdfs"] = 0
            # Admission and insertion share one SQLite write transaction.
            await db.execute("BEGIN IMMEDIATE")
            cursor = await db.execute(
                """SELECT COUNT(*) AS active, COUNT(CASE WHEN owner_id = ? THEN 1 END) AS owned
                   FROM jobs WHERE status IN ('queued', 'running')""",
                (ctx.user_id,),
            )
            counts = await cursor.fetchone()
            if counts["owned"] or counts["active"] >= settings.max_active_research_jobs:
                message = (
                    "你的账号已有一项调研正在执行，请等待完成或先取消。"
                    if counts["owned"]
                    else "体验站的调研席位已满，请稍等片刻再试。"
                )
                raise HTTPException(429, message, headers={"Retry-After": "20"})

        if project_id:
            pcur = await db.execute(
                "SELECT project_id FROM projects WHERE project_id = ? AND owner_id = ?",
                (project_id, ctx.user_id),
            )
            if not await pcur.fetchone():
                raise HTTPException(status_code=404, detail="Project not found")
        else:
            project_id = f"proj_{uuid.uuid4().hex[:12]}"
            await db.execute(
                """
                INSERT INTO projects (project_id, owner_id, title, topic, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (project_id, ctx.user_id, body.query[:60], body.query, now, now),
            )

        if (body.scope.project_only or body.scope.paper_ids) and not body.project_id:
            raise HTTPException(422, "请先选择项目")
        if body.scope.paper_ids:
            ids = set(body.scope.paper_ids)
            placeholders = ",".join("?" for _ in ids)
            cur = await db.execute(
                "SELECT COUNT(*) FROM papers WHERE project_id = ? AND owner_id = ? "
                f"AND paper_id IN ({placeholders})",
                (project_id, ctx.user_id, *ids),
            )
            if (await cur.fetchone())[0] != len(ids):
                raise HTTPException(404, "所选论文不在当前项目")
        await db.execute(
            """
            INSERT INTO jobs (
                job_id, project_id, owner_id, query, mode, year_from, year_to,
                budget_json, status, current_stage, created_at, updated_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'queued', 'queued', ?, ?)
            """,
            (
                job_id,
                project_id,
                ctx.user_id,
                body.query.strip(),
                body.mode,
                body.year_from,
                body.year_to,
                json.dumps(
                    {**budget, "scope": body.scope.model_dump()},
                    ensure_ascii=False,
                ),
                now,
                now,
            ),
        )
        await db.commit()

    await append_job_event(
        job_id=job_id,
        event_type="job.started",
        stage="queued",
        payload={"query": body.query.strip(), "mode": body.mode, "project_id": project_id},
    )

    if body.auto_start and dispatcher is not None:
        dispatcher(job_id, ctx)

    async with get_db() as db:
        cur = await db.execute("SELECT * FROM jobs WHERE job_id = ?", (job_id,))
        row = await cur.fetchone()
    return _row_to_job(row)


@router.get("/{job_id}", response_model=JobOut)
async def get_job(job_id: str, ctx: RequestContext = Depends(require_context)):
    async with get_db() as db:
        cur = await db.execute(
            "SELECT * FROM jobs WHERE job_id = ? AND owner_id = ?",
            (job_id, ctx.user_id),
        )
        row = await cur.fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Job not found")
    return _row_to_job(row)


@router.post("/{job_id}/cancel")
async def cancel_job(job_id: str, ctx: RequestContext = Depends(require_context)):
    now = _now()
    async with get_db() as db:
        cur = await db.execute(
            "SELECT status FROM jobs WHERE job_id = ? AND owner_id = ?",
            (job_id, ctx.user_id),
        )
        row = await cur.fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Job not found")
        if row["status"] in TERMINAL_STATUSES:
            return {"job_id": job_id, "status": row["status"], "cancel_requested": False}

        await db.execute(
            """
            UPDATE jobs
            SET cancel_requested = 1,
                status = CASE WHEN status = 'queued' THEN 'cancelled' ELSE status END,
                stop_reason = CASE
                    WHEN status = 'queued' THEN 'user_cancelled' ELSE stop_reason
                END,
                finished_at = CASE WHEN status = 'queued' THEN ? ELSE finished_at END,
                updated_at = ?
            WHERE job_id = ? AND owner_id = ?
            """,
            (now, now, job_id, ctx.user_id),
        )
        await db.commit()

    await append_job_event(
        job_id=job_id,
        event_type="job.cancel_requested",
        stage="cancelled",
        payload={"reason": "user_cancelled"},
    )
    return {"job_id": job_id, "cancel_requested": True}


async def _fetch_job_artifacts(job_id: str, ctx: RequestContext):
    async with get_db() as db:
        j_cur = await db.execute(
            "SELECT * FROM jobs WHERE job_id = ? AND owner_id = ?",
            (job_id, ctx.user_id),
        )
        job_row = await j_cur.fetchone()
        if not job_row:
            raise HTTPException(status_code=404, detail="Job not found")

        art_cur = await db.execute(
            """
            SELECT artifact_id, type, version, content, citation_map_json, created_at
            FROM artifacts
            WHERE job_id = ?
            ORDER BY created_at ASC
            """,
            (job_id,),
        )
        artifacts = [
            {
                "artifact_id": r["artifact_id"],
                "type": r["type"],
                "version": r["version"],
                "content": r["content"],
                "citation_map": json.loads(r["citation_map_json"] or "{}"),
                "created_at": r["created_at"],
            }
            for r in await art_cur.fetchall()
        ]

        ev_cur = await db.execute(
            """
            SELECT e.evidence_id, e.paper_id, e.page_no, e.section, e.char_start, e.char_end,
                   e.quote, e.context, e.retrieval_score, e.rerank_score, e.source_kind,
                   e.verified_status, p.title AS paper_title, p.year AS paper_year,
                   p.venue, p.doi, p.arxiv_id, p.source_url, f.version
            FROM evidences e
            LEFT JOIN evidence_files f ON f.evidence_id = e.evidence_id
            LEFT JOIN papers p ON e.paper_id = p.paper_id
            WHERE e.job_id = ?
            ORDER BY e.evidence_id ASC
            """,
            (job_id,),
        )
        evidences = []
        for r in await ev_cur.fetchall():
            d = dict(r)
            d["label"] = d["evidence_id"].split(":")[-1]
            evidences.append(d)

        cl_cur = await db.execute(
            """
            SELECT claim_id, text, evidence_ids_json, verdict, confidence,
                   issue_type, revised_from, notes
            FROM claims
            WHERE job_id = ?
            ORDER BY claim_id ASC
            """,
            (job_id,),
        )
        claims = [
            {
                "claim_id": r["claim_id"].split(":")[-1],
                "full_claim_id": r["claim_id"],
                "text": r["text"],
                "evidence_ids": json.loads(r["evidence_ids_json"] or "[]"),
                "verdict": r["verdict"],
                "confidence": r["confidence"],
                "issue_type": r["issue_type"],
                "revised_from": r["revised_from"],
                "notes": r["notes"],
            }
            for r in await cl_cur.fetchall()
        ]

        tr_cur = await db.execute(
            """
            SELECT trace_id, span_id, stage, input_json, output_json,
                   duration_ms, tokens, error, model_version, created_at
            FROM traces
            WHERE job_id = ?
            ORDER BY created_at ASC
            """,
            (job_id,),
        )
        traces = [
            {
                "trace_id": r["trace_id"],
                "span_id": r["span_id"],
                "stage": r["stage"],
                "input": json.loads(r["input_json"] or "{}"),
                "output": json.loads(r["output_json"] or "{}"),
                "duration_ms": r["duration_ms"],
                "tokens": r["tokens"],
                "error": r["error"],
                "model_version": r["model_version"],
                "created_at": r["created_at"],
            }
            for r in await tr_cur.fetchall()
        ]

        evt_cur = await db.execute(
            """
            SELECT seq, event_type, stage, payload_json, created_at
            FROM job_events
            WHERE job_id = ?
            ORDER BY seq ASC
            """,
            (job_id,),
        )
        events = [
            {
                "seq": r["seq"],
                "type": r["event_type"],
                "stage": r["stage"],
                "payload": json.loads(r["payload_json"] or "{}"),
                "timestamp": r["created_at"],
            }
            for r in await evt_cur.fetchall()
        ]

    return {
        "job": _row_to_job(job_row).model_dump(),
        "artifacts": artifacts,
        "evidences": evidences,
        "claims": claims,
        "traces": traces,
        "events": events,
    }


@router.get("/{job_id}/artifacts")
async def get_research_job_artifacts(job_id: str, ctx: RequestContext = Depends(require_context)):
    return await _fetch_job_artifacts(job_id, ctx)


@artifacts_alias_router.get("/{job_id}/artifacts")
async def get_job_artifacts_alias(job_id: str, ctx: RequestContext = Depends(require_context)):
    return await _fetch_job_artifacts(job_id, ctx)


@router.get("/{job_id}/events")
async def stream_job_events(
    job_id: str,
    request: Request,
    ctx: RequestContext = Depends(require_context),
    last_event_id: str | None = Header(default=None, alias="Last-Event-ID"),
):
    async with get_db() as db:
        cur = await db.execute(
            "SELECT job_id, status FROM jobs WHERE job_id = ? AND owner_id = ?",
            (job_id, ctx.user_id),
        )
        job_row = await cur.fetchone()
    if not job_row:
        raise HTTPException(status_code=404, detail="Job not found")

    try:
        last_seq = int(last_event_id) if last_event_id is not None else 0
    except ValueError:
        last_seq = 0

    async def event_generator():
        nonlocal last_seq
        while True:
            if await request.is_disconnected():
                break

            async with get_db() as db:
                ev_cur = await db.execute(
                    """
                    SELECT seq, job_id, event_type, stage, payload_json, created_at
                    FROM job_events
                    WHERE job_id = ? AND seq > ?
                    ORDER BY seq ASC
                    """,
                    (job_id, last_seq),
                )
                events = await ev_cur.fetchall()

                j_cur = await db.execute(
                    "SELECT status FROM jobs WHERE job_id = ?",
                    (job_id,),
                )
                j_row = await j_cur.fetchone()

            for ev in events:
                last_seq = ev["seq"]
                yield {
                    "id": str(ev["seq"]),
                    "event": ev["event_type"],
                    "data": json.dumps(
                        {
                            "seq": ev["seq"],
                            "jobId": ev["job_id"],
                            "type": ev["event_type"],
                            "stage": ev["stage"],
                            "timestamp": ev["created_at"],
                            "payload": json.loads(ev["payload_json"] or "{}"),
                        },
                        ensure_ascii=False,
                    ),
                }

            if j_row and j_row["status"] in TERMINAL_STATUSES and not events:
                break

            await asyncio.sleep(0.5)

    return EventSourceResponse(
        event_generator(),
        ping=15,
        ping_message_factory=lambda: ServerSentEvent(comment="keepalive"),
        send_timeout=30,
        headers={"Cache-Control": "private, no-store, no-transform"},
    )
