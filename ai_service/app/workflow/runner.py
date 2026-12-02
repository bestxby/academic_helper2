import asyncio
import json
import uuid
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from app.config import get_settings
from app.db import get_db
from app.deps import RequestContext
from app.retrieval.clients import Embedder, HttpEmbedder, HttpReranker, Reranker
from app.sources.academic import download_pdf, lookup_crossref, search_academic_sources
from app.workflow.graph import build_research_graph
from app.workflow.llm import LLMClient, OpenAILLMClient, verifier_client_for
from app.workflow.state import (
    CrossrefLookup,
    OnlineSearcher,
    PdfDownloader,
    ResearchState,
    WorkflowDeps,
)

_RUNNING_TASKS: dict[str, asyncio.Task] = {}


def _now() -> str:
    return datetime.now(UTC).isoformat()


async def _append_event(
    db_path: Path,
    job_id: str,
    event_type: str,
    stage: str,
    payload: dict[str, Any] | None = None,
) -> int:
    now = _now()
    async with get_db(db_path) as db:
        cur = await db.execute(
            """
            INSERT INTO job_events (job_id, event_type, stage, payload_json, created_at)
            VALUES (?, ?, ?, ?, ?)
            """,
            (job_id, event_type, stage, json.dumps(payload or {}, ensure_ascii=False), now),
        )
        await db.execute(
            "UPDATE jobs SET current_stage = ?, updated_at = ? WHERE job_id = ?",
            (stage, now, job_id),
        )
        await db.commit()
        return int(cur.lastrowid)


async def _record_span(
    db_path: Path,
    job_id: str,
    stage: str,
    input_data: dict[str, Any],
    output_data: dict[str, Any],
    duration_ms: int,
    tokens: int,
    error: str | None,
    model_version: str,
) -> None:
    now = _now()
    trace_id = f"tr_{uuid.uuid4().hex[:12]}"
    span_id = f"sp_{uuid.uuid4().hex[:10]}"
    async with get_db(db_path) as db:
        await db.execute(
            """
            INSERT INTO traces (
                trace_id, span_id, parent_id, job_id, stage,
                input_json, output_json, duration_ms, tokens, error, model_version, created_at
            )
            VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                trace_id,
                span_id,
                job_id,
                stage,
                json.dumps(input_data, ensure_ascii=False),
                json.dumps(output_data, ensure_ascii=False),
                duration_ms,
                tokens,
                error,
                model_version,
                now,
            ),
        )
        await db.commit()


async def _is_cancel_requested(db_path: Path, job_id: str) -> bool:
    async with get_db(db_path) as db:
        cur = await db.execute(
            "SELECT cancel_requested, status FROM jobs WHERE job_id = ?",
            (job_id,),
        )
        row = await cur.fetchone()
    if not row:
        return True
    return bool(row["cancel_requested"]) or row["status"] == "cancelled"


async def _persist_outputs(db_path: Path, job_id: str, final_state: ResearchState) -> None:
    now = _now()
    async with get_db(db_path) as db:
        # Clear any prior rows for idempotent retries
        await db.execute("DELETE FROM evidences WHERE job_id = ?", (job_id,))
        await db.execute("DELETE FROM claims WHERE job_id = ?", (job_id,))
        await db.execute("DELETE FROM artifacts WHERE job_id = ?", (job_id,))

        for ev in final_state.get("evidences", []):
            ev_pk = f"{job_id}:{ev['evidence_id']}"
            await db.execute(
                """
                INSERT INTO evidences (
                    evidence_id, job_id, paper_id, page_no, section,
                    char_start, char_end, quote, context,
                    retrieval_score, rerank_score, source_kind, verified_status
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    ev_pk,
                    job_id,
                    ev["paper_id"],
                    ev.get("page_no"),
                    ev.get("section", ""),
                    int(ev.get("char_start", 0)),
                    int(ev.get("char_end", 0)),
                    ev.get("quote", ""),
                    ev.get("context", ""),
                    float(ev.get("rrf_score", 0.0)),
                    ev.get("rerank_score"),
                    ev.get("source_kind", "abstract"),
                    ev.get("verified_status")
                    or (
                        "metadata_grounded"
                        if (ev.get("doi") or ev.get("arxiv_id"))
                        else "unverified"
                    ),
                ),
            )

            if ev.get("version"):
                await db.execute(
                    "INSERT INTO evidence_files VALUES (?, ?)", (ev_pk, ev["version"])
                )

        claims_to_save = final_state.get("verified_claims") or final_state.get(
            "candidate_claims", []
        )
        for idx, claim in enumerate(claims_to_save, 1):
            cl_pk = f"{job_id}:{claim.get('claim_id') or f'C{idx:02d}'}"
            await db.execute(
                """
                INSERT INTO claims (
                    claim_id, job_id, text, evidence_ids_json,
                    verdict, confidence, issue_type, revised_from, notes
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    cl_pk,
                    job_id,
                    claim.get("text", ""),
                    json.dumps(claim.get("evidence_ids", []), ensure_ascii=False),
                    claim.get("verdict", "unverified"),
                    float(claim.get("confidence", 0.0)),
                    claim.get("issue_type"),
                    claim.get("revised_from"),
                    claim.get("notes", ""),
                ),
            )

        artifacts_to_save = [
            (
                "report_markdown",
                final_state.get("report_markdown", ""),
                final_state.get("citation_map", {}),
            ),
            (
                "literature_matrix",
                json.dumps(final_state.get("matrix_rows", []), ensure_ascii=False),
                {},
            ),
            (
                "references_bibtex",
                final_state.get("references_bibtex", ""),
                {},
            ),
            (
                "verification_summary",
                json.dumps(final_state.get("verification_summary", {}), ensure_ascii=False),
                {},
            ),
            (
                "sufficiency_summary",
                json.dumps(
                    {
                        "sub_questions": final_state.get("sub_questions", []),
                        "used_queries": final_state.get("used_queries", []),
                        "sufficiency": final_state.get("sufficiency", {}),
                        "missing_gaps": final_state.get("missing_gaps", []),
                        "invalid_citations": final_state.get("invalid_citations", []),
                        "total_tokens": final_state.get("total_tokens", 0),
                    },
                    ensure_ascii=False,
                ),
                {},
            ),
        ]

        for art_type, content, cmap in artifacts_to_save:
            await db.execute(
                """
                INSERT INTO artifacts (
                    artifact_id, job_id, type, version, content, citation_map_json, created_at
                )
                VALUES (?, ?, ?, 1, ?, ?, ?)
                """,
                (
                    f"art_{uuid.uuid4().hex[:12]}",
                    job_id,
                    art_type,
                    content,
                    json.dumps(cmap, ensure_ascii=False),
                    now,
                ),
            )
        await db.commit()


async def execute_research_job(
    job_id: str,
    ctx: RequestContext,
    *,
    llm: LLMClient | None = None,
    verifier_llm: LLMClient | None = None,
    embedder: Embedder | None = None,
    reranker: Reranker | None = None,
    search_online: OnlineSearcher | None = None,
    download_pdf_fn: PdfDownloader | None = None,
    crossref_lookup: CrossrefLookup | None = None,
    db_path: Path | None = None,
    pdf_cache_dir: Path | None = None,
) -> ResearchState:
    settings = get_settings()
    resolved_db = db_path or settings.research_db_path
    resolved_cache = pdf_cache_dir or settings.pdf_cache_dir

    async with get_db(resolved_db) as db:
        cur = await db.execute("SELECT * FROM jobs WHERE job_id = ?", (job_id,))
        row = await cur.fetchone()
        if not row:
            raise ValueError(f"Job not found: {job_id}")
        job = dict(row)
        if job["status"] == "cancelled" or job["cancel_requested"]:
            return ResearchState(job_id=job_id, cancelled=True, stop_reason="user_cancelled")
        await db.execute(
            "UPDATE jobs SET status = 'running', current_stage = 'router', updated_at = ? "
            "WHERE job_id = ?",
            (_now(), job_id),
        )
        await db.commit()

    budget = json.loads(job.get("budget_json") or "{}")
    timeout_s = int(budget.get("timeout_seconds", 300))

    llm_client = llm or OpenAILLMClient(
        base_url=ctx.llm_base_url,
        api_key=ctx.llm_api_key,
        model=ctx.llm_model,
    )
    verifier_client = verifier_llm or (llm if llm is not None else verifier_client_for(llm_client))
    emb_client = embedder or HttpEmbedder()
    rer_client = reranker if reranker is not None else HttpReranker()

    async def emit(ev_type: str, stage: str, payload: dict[str, Any]) -> None:
        await _append_event(resolved_db, job_id, ev_type, stage, payload)

    async def rec_span(
        stage: str,
        inp: dict[str, Any],
        out: dict[str, Any],
        dur_ms: int,
        toks: int,
        err: str | None,
        model_ver: str,
    ) -> None:
        await _record_span(resolved_db, job_id, stage, inp, out, dur_ms, toks, err, model_ver)

    async def chk_cancel() -> bool:
        return await _is_cancel_requested(resolved_db, job_id)

    deps = WorkflowDeps(
        llm=llm_client,
        embedder=emb_client,
        reranker=rer_client,
        db_path=resolved_db,
        pdf_cache_dir=resolved_cache,
        emit_event=emit,
        record_span=rec_span,
        is_cancelled=chk_cancel,
        search_online=search_online or search_academic_sources,
        download_pdf_fn=download_pdf_fn or download_pdf,
        crossref_lookup=crossref_lookup or lookup_crossref,
        verifier_llm=verifier_client,
    )

    initial_state: ResearchState = {
        "job_id": job_id,
        "project_id": job["project_id"],
        "owner_id": job["owner_id"],
        "query": job["query"],
        "mode": job["mode"],
        "year_from": job["year_from"],
        "year_to": job["year_to"],
        "max_iterations": int(budget.get("max_iterations", 2)),
        "max_pdfs": int(budget.get("max_pdfs", 5)),
        "timeout_seconds": timeout_s,
        "scope": budget.get("scope", {}),
    }

    graph = build_research_graph(deps)
    try:
        async with asyncio.timeout(timeout_s):
            final_state: ResearchState = await graph.ainvoke(initial_state)

        await _persist_outputs(resolved_db, job_id, final_state)

        is_cancelled = bool(final_state.get("cancelled")) or await chk_cancel()
        terminal_status = "cancelled" if is_cancelled else "finished"
        stop_reason = final_state.get("stop_reason") or (
            "user_cancelled" if is_cancelled else "completed"
        )
        now = _now()
        async with get_db(resolved_db) as db:
            await db.execute(
                """
                UPDATE jobs
                SET status = ?, current_stage = ?, stop_reason = ?,
                    updated_at = ?, finished_at = ?
                WHERE job_id = ?
                """,
                (terminal_status, terminal_status, stop_reason, now, now, job_id),
            )
            await db.commit()

        await _append_event(
            resolved_db,
            job_id,
            f"job.{terminal_status}",
            terminal_status,
            {
                "stop_reason": stop_reason,
                "evidences_count": len(final_state.get("evidences", [])),
                "total_tokens": final_state.get("total_tokens", 0),
            },
        )
        return final_state
    except TimeoutError:
        now = _now()
        async with get_db(resolved_db) as db:
            await db.execute(
                """
                UPDATE jobs
                SET status = 'failed', current_stage = 'failed',
                    stop_reason = 'timeout', error_message = ?,
                    updated_at = ?, finished_at = ?
                WHERE job_id = ?
                """,
                (f"Job exceeded timeout ({timeout_s}s)", now, now, job_id),
            )
            await db.commit()
        await _append_event(
            resolved_db,
            job_id,
            "job.failed",
            "failed",
            {"error": f"timeout ({timeout_s}s)", "stop_reason": "timeout"},
        )
        raise
    except Exception as exc:
        now = _now()
        err_msg = f"{type(exc).__name__}: {exc}"
        async with get_db(resolved_db) as db:
            await db.execute(
                """
                UPDATE jobs
                SET status = 'failed', current_stage = 'failed',
                    stop_reason = 'runtime_error', error_message = ?,
                    updated_at = ?, finished_at = ?
                WHERE job_id = ?
                """,
                (err_msg, now, now, job_id),
            )
            await db.commit()
        await _append_event(
            resolved_db,
            job_id,
            "job.failed",
            "failed",
            {"error": err_msg, "stop_reason": "runtime_error"},
        )
        raise


def schedule_research_job(job_id: str, ctx: RequestContext, **kwargs: Any) -> asyncio.Task:
    task = asyncio.create_task(execute_research_job(job_id, ctx, **kwargs))
    _RUNNING_TASKS[job_id] = task

    def _cleanup(_t: asyncio.Task) -> None:
        _RUNNING_TASKS.pop(job_id, None)

    task.add_done_callback(_cleanup)
    return task
