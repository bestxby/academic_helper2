from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Any, TypedDict

from app.retrieval.clients import Embedder, Reranker
from app.sources.models import AcademicPaper
from app.workflow.llm import LLMClient


class ResearchState(TypedDict, total=False):
    # Job metadata & constraints
    job_id: str
    project_id: str
    owner_id: str
    query: str
    mode: str
    year_from: int | None
    year_to: int | None
    max_iterations: int
    max_pdfs: int
    scope: dict[str, Any]
    timeout_seconds: int

    # Planning & query history
    sub_questions: list[str]
    search_queries: list[str]
    pending_queries: list[str]
    used_queries: list[str]

    # Accumulated papers & grounded evidences
    papers: list[dict[str, Any]]
    evidences: list[dict[str, Any]]
    source_errors: list[str]
    pdfs_ingested: int

    # Analysis & sufficiency judge
    matrix_rows: list[dict[str, Any]]
    candidate_claims: list[dict[str, Any]]
    sufficiency: dict[str, Any]
    missing_gaps: list[str]

    # Loop control
    iteration: int
    new_evidence_last_round: int
    decision: str
    stop_reason: str
    cancelled: bool

    # Final deliverables & verification
    report_markdown: str
    citation_map: dict[str, Any]
    references_bibtex: str
    invalid_citations: list[str]
    verified_claims: list[dict[str, Any]]
    verification_summary: dict[str, Any]
    total_tokens: int


EventEmitter = Callable[[str, str, dict[str, Any]], Awaitable[None]]
SpanRecorder = Callable[
    [str, dict[str, Any], dict[str, Any], int, int, str | None, str],
    Awaitable[None],
]
CancelChecker = Callable[[], Awaitable[bool]]
OnlineSearcher = Callable[
    [str, int, int | None, int | None], Awaitable[tuple[list[AcademicPaper], list[str]]]
]
PdfDownloader = Callable[[str, Path, str], Awaitable[Path]]
CrossrefLookup = Callable[[str | None, str | None], Awaitable[AcademicPaper | None]]


@dataclass(slots=True)
class WorkflowDeps:
    llm: LLMClient
    embedder: Embedder
    reranker: Reranker | None
    db_path: Path
    pdf_cache_dir: Path
    emit_event: EventEmitter
    record_span: SpanRecorder
    is_cancelled: CancelChecker
    search_online: OnlineSearcher
    download_pdf_fn: PdfDownloader
    crossref_lookup: CrossrefLookup | None = None
    verifier_llm: LLMClient | None = None
