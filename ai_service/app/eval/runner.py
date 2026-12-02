import asyncio
import hashlib
import json
import math
import sys
import time
import uuid
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from app.config import get_settings
from app.db import get_db, init_db
from app.deps import RequestContext
from app.eval.models import EvalGroup, EvalSummary, EvalTask, RunManifest, TaskMetrics
from app.retrieval.clients import Embedder, HttpEmbedder, HttpReranker, Reranker
from app.sources.academic import download_pdf, lookup_crossref, search_academic_sources
from app.workflow.llm import LLMClient, OpenAILLMClient, verifier_client_for
from app.workflow.runner import execute_research_job
from app.workflow.state import CrossrefLookup, OnlineSearcher, PdfDownloader


def sha256_file(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def load_eval_tasks(path: Path) -> list[EvalTask]:
    raw = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(raw, list) or not raw:
        raise ValueError("Evaluation dataset must be a non-empty JSON list")
    tasks = [EvalTask.model_validate(item) for item in raw]
    ids = [t.task_id for t in tasks]
    if len(set(ids)) != len(ids):
        raise ValueError("Duplicate task_id found in evaluation dataset")
    return tasks


def _percentile(values: list[int | float], p: float) -> float:
    if not values:
        return 0.0
    ordered = sorted(float(v) for v in values)
    idx = max(0, min(len(ordered) - 1, math.ceil((p / 100.0) * len(ordered)) - 1))
    return round(ordered[idx], 2)


def summarize_metrics(details: list[TaskMetrics]) -> EvalSummary:
    n = max(1, len(details))
    failures = [d for d in details if d.error is not None]
    answerable = [d for d in details if not d.abstained and d.error is None]

    def _mean(vals: list[float]) -> float:
        return round(sum(vals) / len(vals), 4) if vals else 0.0

    latencies = [d.latency_ms for d in details]
    return EvalSummary(
        total_tasks=len(details),
        failure_count=len(failures),
        task_completion_rate=round(sum(1 for d in details if d.completed) / n, 4),
        abstention_accuracy=round(sum(1 for d in details if d.abstention_correct) / n, 4),
        mean_citation_validity=_mean([d.citation_validity_rate for d in answerable]),
        mean_claim_support=_mean([d.claim_support_rate for d in answerable]),
        mean_sub_question_coverage=_mean([d.sub_question_coverage for d in answerable]),
        mean_invalid_citations=_mean([float(d.invalid_citations_count) for d in details]),
        mean_iterations=_mean([float(d.iterations) for d in details]),
        latency_p50_ms=_percentile(latencies, 50),
        latency_p95_ms=_percentile(latencies, 95),
        mean_tokens=_mean([float(d.total_tokens) for d in details]),
    )


def write_immutable_run(
    output_root: Path,
    manifest: RunManifest,
    summary: EvalSummary,
    details: list[TaskMetrics],
) -> Path:
    run_dir = output_root / manifest.run_id
    run_dir.mkdir(parents=True, exist_ok=False)

    (run_dir / "manifest.json").write_text(manifest.model_dump_json(indent=2), encoding="utf-8")
    (run_dir / "summary.json").write_text(summary.model_dump_json(indent=2), encoding="utf-8")
    (run_dir / "details.json").write_text(
        json.dumps([d.model_dump() for d in details], indent=2, ensure_ascii=False),
        encoding="utf-8",
    )

    md_lines = [
        f"# Evaluation Run: {manifest.run_id}",
        "",
        f"- **Group**: `{manifest.group}`",
        f"- **LLM**: `{manifest.llm_model}` | **Embedding**: `{manifest.embedding_model}` | "
        f"**Reranker**: `{manifest.reranker_model}`",
        f"- **Eval Set SHA-256**: `{manifest.eval_set_sha256}` ({manifest.task_count} tasks)",
        "",
        "## Summary Metrics",
        "",
        "| Metric | Value |",
        "| :--- | ---: |",
        f"| Task Completion Rate | {summary.task_completion_rate:.4f} |",
        f"| Abstention Accuracy | {summary.abstention_accuracy:.4f} |",
        f"| Citation Validity Rate | {summary.mean_citation_validity:.4f} |",
        f"| Claim Support Rate | {summary.mean_claim_support:.4f} |",
        f"| Sub-Question Coverage | {summary.mean_sub_question_coverage:.4f} |",
        f"| Mean Invalid Citations | {summary.mean_invalid_citations:.2f} |",
        f"| Mean Iterations | {summary.mean_iterations:.2f} |",
        f"| Latency P50 / P95 (ms) | {summary.latency_p50_ms} / {summary.latency_p95_ms} |",
        f"| Mean Tokens | {summary.mean_tokens:.1f} |",
        f"| Failures | {summary.failure_count} |",
    ]
    (run_dir / "summary.md").write_text("\n".join(md_lines) + "\n", encoding="utf-8")
    return run_dir


def compare_runs(before_dir: Path, after_dir: Path) -> dict[str, Any]:
    m_before = RunManifest.model_validate_json((before_dir / "manifest.json").read_text("utf-8"))
    m_after = RunManifest.model_validate_json((after_dir / "manifest.json").read_text("utf-8"))
    if m_before.eval_set_sha256 != m_after.eval_set_sha256:
        raise ValueError(
            "Cannot compare runs with different eval_set_sha256: "
            f"{m_before.eval_set_sha256[:12]} vs {m_after.eval_set_sha256[:12]}"
        )

    s_before = EvalSummary.model_validate_json((before_dir / "summary.json").read_text("utf-8"))
    s_after = EvalSummary.model_validate_json((after_dir / "summary.json").read_text("utf-8"))

    gate_keys = (
        "task_completion_rate",
        "abstention_accuracy",
        "mean_citation_validity",
        "mean_claim_support",
        "mean_sub_question_coverage",
    )
    deltas: dict[str, float] = {}
    gates: dict[str, bool] = {}
    for key in gate_keys:
        b_val = float(getattr(s_before, key))
        a_val = float(getattr(s_after, key))
        delta = round(a_val - b_val, 4)
        deltas[key] = delta
        gates[f"no_regression:{key}"] = a_val + 1e-9 >= b_val

    gates["at_least_one_improvement"] = any(deltas[k] > 0.0 for k in gate_keys)
    return {
        "before_run_id": m_before.run_id,
        "after_run_id": m_after.run_id,
        "before_group": m_before.group,
        "after_group": m_after.group,
        "eval_set_sha256": m_before.eval_set_sha256,
        "deltas": deltas,
        "gates": gates,
        "accepted": all(gates.values()),
    }


async def evaluate_group(
    *,
    group: EvalGroup,
    eval_set_path: Path,
    output_root: Path,
    llm: LLMClient | None = None,
    verifier_llm: LLMClient | None = None,
    embedder: Embedder | None = None,
    reranker: Reranker | None = None,
    search_online: OnlineSearcher | None = None,
    download_pdf_fn: PdfDownloader | None = None,
    crossref_lookup: CrossrefLookup | None = None,
    work_dir: Path | None = None,
    concurrency: int = 1,
) -> tuple[Path, RunManifest, EvalSummary, list[TaskMetrics]]:
    settings = get_settings()
    tasks = load_eval_tasks(eval_set_path)
    llm_client = llm or OpenAILLMClient()
    verifier = verifier_llm or (llm if llm is not None else verifier_client_for(llm_client))
    emb_client = embedder or HttpEmbedder()
    rer_client = reranker if reranker is not None else HttpReranker()

    run_ts = datetime.now(UTC).strftime("%Y%m%d-%H%M%S")
    run_id = f"{run_ts}-{group}-{uuid.uuid4().hex[:6]}"
    eval_work = work_dir or (output_root / f".work_{run_id}")
    eval_work.mkdir(parents=True, exist_ok=True)
    pdf_cache = eval_work / "pdf_cache"
    pdf_cache.mkdir(parents=True, exist_ok=True)
    sem = asyncio.Semaphore(max(1, concurrency))

    async def _run_one(task: EvalTask) -> TaskMetrics:
        async with sem:
            t0 = time.perf_counter()
            try:
                if group == "B0_plain_llm":
                    resp = await llm_client.chat_text(
                        "你是科研助手，请直接回答以下研究问题并给出参考文献。",
                        task.query,
                        temperature=0.3,
                        max_tokens=1500,
                    )
                    latency_ms = int((time.perf_counter() - t0) * 1000)
                    low_text = resp.content.lower()
                    abstained = any(
                        kw in low_text
                        for kw in (
                            "无法回答",
                            "证据不足",
                            "尚未发布",
                            "尚未公开",
                            "不存在",
                            "虚构",
                            "does not exist",
                            "fictional",
                            "cannot verify",
                            "no peer-reviewed",
                            "not yet published",
                        )
                    )
                    m = TaskMetrics(
                        task_id=task.task_id,
                        category=task.category,
                        completed=bool(resp.content.strip()),
                        abstained=abstained,
                        abstention_correct=(abstained != task.expected_should_answer),
                        citation_validity_rate=0.0,
                        claim_support_rate=0.0,
                        sub_question_coverage=0.5 if resp.content.strip() else 0.0,
                        evidences_count=0,
                        invalid_citations_count=0,
                        iterations=0,
                        latency_ms=latency_ms,
                        total_tokens=resp.total_tokens,
                        stop_reason="plain_llm",
                    )
                    print(
                        f"[{group}] {task.task_id} done in {latency_ms}ms "
                        f"abstained={abstained} ok={m.abstention_correct}",
                        file=sys.stderr,
                        flush=True,
                    )
                    return m

                # Configure mode/budget per experimental group
                mode = "fast" if group == "B2_fixed_rag" else "deep"
                max_iter = 0 if group in {"B2_fixed_rag", "Ablation_no_reflect"} else 2
                max_pdfs = 0 if group == "B2_fixed_rag" else 3

                db_path = eval_work / f"eval_{task.task_id}.db"
                await init_db(db_path)

                proj_id = f"proj_{task.task_id}"
                job_id = f"job_{task.task_id}_{uuid.uuid4().hex[:6]}"
                now = datetime.now(UTC).isoformat()
                async with get_db(db_path) as db:
                    await db.execute(
                        "INSERT OR IGNORE INTO projects VALUES (?, 'eval', ?, ?, ?, ?)",
                        (proj_id, task.task_id, task.query, now, now),
                    )
                    await db.execute(
                        """
                        INSERT INTO jobs (
                            job_id, project_id, owner_id, query, mode, year_from, year_to,
                            budget_json, status, current_stage, created_at, updated_at
                        )
                        VALUES (?, ?, 'eval', ?, ?, ?, ?, ?, 'queued', 'queued', ?, ?)
                        """,
                        (
                            job_id,
                            proj_id,
                            task.query,
                            mode,
                            task.year_from,
                            task.year_to,
                            json.dumps(
                                {
                                    "max_iterations": max_iter,
                                    "max_pdfs": max_pdfs,
                                    "timeout_seconds": 240,
                                }
                            ),
                            now,
                            now,
                        ),
                    )
                    await db.commit()

                state = await execute_research_job(
                    job_id,
                    RequestContext(user_id="eval"),
                    llm=llm_client,
                    verifier_llm=verifier,
                    embedder=emb_client,
                    reranker=rer_client,
                    search_online=search_online or search_academic_sources,
                    download_pdf_fn=download_pdf_fn or download_pdf,
                    crossref_lookup=crossref_lookup or lookup_crossref,
                    db_path=db_path,
                    pdf_cache_dir=pdf_cache,
                )
                latency_ms = int((time.perf_counter() - t0) * 1000)
                evidences = state.get("evidences", [])
                abstained = (
                    len(evidences) == 0
                    or state.get("decision") == "abstain"
                    or state.get("stop_reason") in {"no_evidence", "insufficient_relevance"}
                )
                v_sum = state.get("verification_summary") or {}
                suff = state.get("sufficiency") or {}
                async with get_db(db_path) as db:
                    records = await db.execute(
                        """SELECT tokens,error FROM traces WHERE job_id=? AND
                           stage IN ('planner','analyst','reflect','writer')""",
                        (job_id,),
                    )
                    main_stages = await records.fetchall()
                main_error = any(row["error"] for row in main_stages)
                unusable_main = main_error and not any(
                    row["tokens"] > 0 and not row["error"] for row in main_stages
                )
                degraded = main_error or any(
                    claim.get("degraded") for claim in state.get("verified_claims", [])
                )

                cit_valid = (
                    0.0
                    if group == "Ablation_no_verifier"
                    else float(v_sum.get("citation_validity_rate", 0.0))
                )
                cl_supp = (
                    0.0
                    if group == "Ablation_no_verifier"
                    else float(v_sum.get("claim_support_rate", 0.0))
                )

                m = TaskMetrics(
                    task_id=task.task_id,
                    category=task.category,
                    completed=bool(state.get("report_markdown")) and not unusable_main,
                    abstained=abstained,
                    abstention_correct=(abstained != task.expected_should_answer)
                    and not unusable_main,
                    citation_validity_rate=cit_valid,
                    claim_support_rate=cl_supp,
                    sub_question_coverage=float(suff.get("coverage_c", 0.0)),
                    evidences_count=len(evidences),
                    invalid_citations_count=len(state.get("invalid_citations", [])),
                    iterations=int(state.get("iteration", 0)),
                    latency_ms=latency_ms,
                    total_tokens=int(state.get("total_tokens", 0)),
                    stop_reason=str(state.get("stop_reason") or ""),
                    degraded=degraded,
                    error=(
                        "Main model did not complete any inference stage" if unusable_main else None
                    ),
                )
                print(
                    f"[{group}] {task.task_id} done in {latency_ms}ms "
                    f"ev={m.evidences_count} cit={cit_valid:.2f} clm={cl_supp:.2f} "
                    f"cov={m.sub_question_coverage:.2f} abst={abstained} stop={m.stop_reason}",
                    file=sys.stderr,
                    flush=True,
                )
                return m
            except Exception as exc:
                latency_ms = int((time.perf_counter() - t0) * 1000)
                print(
                    f"[{group}] {task.task_id} ERROR in {latency_ms}ms: {exc}",
                    file=sys.stderr,
                    flush=True,
                )
                return TaskMetrics(
                    task_id=task.task_id,
                    category=task.category,
                    completed=False,
                    abstained=False,
                    abstention_correct=False,
                    citation_validity_rate=0.0,
                    claim_support_rate=0.0,
                    sub_question_coverage=0.0,
                    evidences_count=0,
                    invalid_citations_count=0,
                    iterations=0,
                    latency_ms=latency_ms,
                    total_tokens=0,
                    stop_reason="error",
                    degraded=True,
                    error=f"{type(exc).__name__}: {exc}",
                )

    details = list(await asyncio.gather(*(_run_one(t) for t in tasks)))

    manifest = RunManifest(
        run_id=run_id,
        group=group,
        eval_set_path=str(eval_set_path),
        eval_set_sha256=sha256_file(eval_set_path),
        llm_model=llm_client.model,
        verifier_model=verifier.model if group != "B0_plain_llm" else None,
        concurrency=concurrency,
        embedding_model=settings.embedding_model,
        reranker_model=settings.reranker_model,
        created_at=datetime.now(UTC).isoformat(),
        task_count=len(tasks),
    )
    summary = summarize_metrics(details)
    run_dir = write_immutable_run(output_root, manifest, summary, details)
    return run_dir, manifest, summary, details
