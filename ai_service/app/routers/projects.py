import hashlib
import json
import uuid
from datetime import UTC, datetime
from pathlib import Path
from typing import Literal

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from app.config import get_settings
from app.db import get_db
from app.deps import RequestContext, require_context
from app.models import ProjectCreate, ProjectOut
from app.retrieval.clients import Embedder, HttpEmbedder, HttpReranker, Reranker
from app.retrieval.indexer import IngestResult, ingest_paper
from app.retrieval.searcher import HybridSearcher, SearchResponse
from app.sources.academic import normalize_arxiv_id, normalize_doi
from app.sources.models import AcademicPaper

router = APIRouter(prefix="/v2/projects", tags=["projects"])

MAX_UPLOAD_BYTES = 30 * 1024 * 1024


def _now() -> str:
    return datetime.now(UTC).isoformat()


def get_embedder() -> Embedder:
    return HttpEmbedder()


def get_reranker() -> Reranker:
    return HttpReranker()


class SearchRequest(BaseModel):
    query: str = Field(..., min_length=1, max_length=2000)
    paper_ids: list[str] = Field(default_factory=list, max_length=30)
    top_k: int = Field(default=8, ge=1, le=30)
    context_budget: int = Field(default=6000, ge=500, le=30000)


@router.get("", response_model=list[ProjectOut])
async def list_projects(ctx: RequestContext = Depends(require_context)):
    async with get_db() as db:
        cursor = await db.execute(
            """
            SELECT project_id, owner_id, title, topic, created_at, updated_at
            FROM projects
            WHERE owner_id = ?
            ORDER BY updated_at DESC
            """,
            (ctx.user_id,),
        )
        rows = await cursor.fetchall()
    return [ProjectOut(**dict(row)) for row in rows]


@router.post("", response_model=ProjectOut, status_code=201)
async def create_project(body: ProjectCreate, ctx: RequestContext = Depends(require_context)):
    now = _now()
    project_id = f"proj_{uuid.uuid4().hex[:12]}"
    async with get_db() as db:
        await db.execute(
            """
            INSERT INTO projects (project_id, owner_id, title, topic, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (project_id, ctx.user_id, body.title.strip(), body.topic.strip(), now, now),
        )
        await db.commit()
    return ProjectOut(
        project_id=project_id,
        owner_id=ctx.user_id,
        title=body.title.strip(),
        topic=body.topic.strip(),
        created_at=now,
        updated_at=now,
    )


@router.get("/{project_id}/papers")
async def list_project_papers(project_id: str, ctx: RequestContext = Depends(require_context)):
    async with get_db() as db:
        proj_cur = await db.execute(
            "SELECT project_id FROM projects WHERE project_id = ? AND owner_id = ?",
            (project_id, ctx.user_id),
        )
        if not await proj_cur.fetchone():
            raise HTTPException(status_code=404, detail="Project not found")
        cur = await db.execute(
            """
            SELECT papers.paper_id, project_id, doi, arxiv_id, title, authors_json, year, venue,
                   source_url, source_kind, full_text_status, document_hash, created_at,
                   r.status AS reading_status,
                   r.reason AS exclusion_reason
            FROM papers LEFT JOIN reading_list r ON r.paper_id = papers.paper_id
            WHERE project_id = ? AND owner_id = ?
            ORDER BY created_at DESC
            """,
            (project_id, ctx.user_id),
        )
        rows = await cur.fetchall()
    return {"project_id": project_id, "papers": [dict(r) for r in rows]}


@router.get("/{project_id}/papers/{paper_id}/file")
async def paper_file(
    project_id: str,
    paper_id: str,
    version: str | None = None,
    ctx: RequestContext = Depends(require_context),
):
    async with get_db() as db:
        cur = await db.execute(
            """SELECT CASE WHEN ? IS NULL OR ? = p.document_hash THEN p.pdf_path
                              ELSE f.path END AS pdf_path
               FROM papers p LEFT JOIN paper_files f ON f.paper_id = p.paper_id AND f.version = ?
               WHERE p.project_id = ? AND p.paper_id = ? AND p.owner_id = ?""",
            (version, version, version, project_id, paper_id, ctx.user_id),
        )
        row = await cur.fetchone()
    if row and row["pdf_path"]:
        path = Path(row["pdf_path"]).resolve()
        if path.is_relative_to(get_settings().pdf_cache_dir.resolve()) and path.is_file():
            return FileResponse(
                path, media_type="application/pdf", headers={"Cache-Control": "private, no-store"}
            )
    raise HTTPException(status_code=404, detail="原 PDF 不可用")


@router.post("/{project_id}/papers", response_model=IngestResult, status_code=201)
async def upload_project_paper(
    project_id: str,
    file: UploadFile = File(...),
    title: str | None = Form(default=None),
    arxiv_id: str | None = Form(default=None),
    doi: str | None = Form(default=None),
    year: int | None = Form(default=None),
    ctx: RequestContext = Depends(require_context),
    embedder: Embedder = Depends(get_embedder),
):
    filename = Path(file.filename or "paper.pdf").name
    if not filename.lower().endswith(".pdf"):
        raise HTTPException(status_code=400, detail="Only PDF files are supported")

    payload = await file.read()
    if len(payload) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="PDF file exceeds 30MB limit")
    if not payload.startswith(b"%PDF-"):
        raise HTTPException(status_code=400, detail="Invalid PDF file header")

    settings = get_settings()
    settings.pdf_cache_dir.mkdir(parents=True, exist_ok=True)
    digest = hashlib.sha256(payload).hexdigest()[:16]
    pdf_path = settings.pdf_cache_dir / f"upload_{ctx.user_id}_{digest}.pdf"

    paper = AcademicPaper(
        title=(title or Path(filename).stem).strip(),
        arxiv_id=arxiv_id.strip() if arxiv_id else None,
        doi=doi.strip() if doi else None,
        year=year,
        source_kind="upload",
    )

    async with get_db() as db:
        proj_cur = await db.execute(
            "SELECT project_id FROM projects WHERE project_id = ? AND owner_id = ?",
            (project_id, ctx.user_id),
        )
        if not await proj_cur.fetchone():
            raise HTTPException(status_code=404, detail="Project not found")

        pdf_path.write_bytes(payload)
        result = await ingest_paper(
            db=db,
            project_id=project_id,
            owner_id=ctx.user_id,
            paper=paper,
            embedder=embedder,
            pdf_path=pdf_path,
        )
    return result


@router.post("/{project_id}/search", response_model=SearchResponse)
async def search_project_papers(
    project_id: str,
    body: SearchRequest,
    ctx: RequestContext = Depends(require_context),
    embedder: Embedder = Depends(get_embedder),
    reranker: Reranker = Depends(get_reranker),
):
    async with get_db() as db:
        proj_cur = await db.execute(
            "SELECT project_id FROM projects WHERE project_id = ? AND owner_id = ?",
            (project_id, ctx.user_id),
        )
        if not await proj_cur.fetchone():
            raise HTTPException(status_code=404, detail="Project not found")

        searcher = HybridSearcher(embedder=embedder, reranker=reranker)
        return await searcher.search(
            db=db,
            query=body.query,
            paper_ids=body.paper_ids,
            project_id=project_id,
            owner_id=ctx.user_id,
            top_k=body.top_k,
            context_budget=body.context_budget,
        )


class ReadingEntry(BaseModel):
    paper: AcademicPaper
    status: Literal["included", "later", "excluded"] = "included"
    reason: str = Field(default="", max_length=500)


@router.post("/{project_id}/reading")
async def save_reading(
    project_id: str,
    body: ReadingEntry,
    ctx: RequestContext = Depends(require_context),
    embedder: Embedder = Depends(get_embedder),
):
    paper = body.paper
    async with get_db() as db:
        await db.execute("BEGIN IMMEDIATE")
        cur = await db.execute(
            "SELECT 1 FROM projects WHERE project_id=? AND owner_id=?", (project_id, ctx.user_id)
        )
        if not await cur.fetchone():
            raise HTTPException(404, "项目不可用")
        cur = await db.execute(
            """SELECT paper_id FROM papers WHERE project_id=? AND owner_id=? AND
               (doi=? OR arxiv_id=? OR (lower(trim(title))=lower(trim(?))
               AND (doi IS NULL OR ? IS NULL OR doi=?)
               AND (arxiv_id IS NULL OR ? IS NULL OR arxiv_id=?))) LIMIT 1""",
            (
                project_id,
                ctx.user_id,
                normalize_doi(paper.doi),
                normalize_arxiv_id(paper.arxiv_id),
                paper.title,
                normalize_doi(paper.doi),
                normalize_doi(paper.doi),
                normalize_arxiv_id(paper.arxiv_id),
                normalize_arxiv_id(paper.arxiv_id),
            ),
        )
        row = await cur.fetchone()
        if row:
            paper_id = row["paper_id"]
        else:
            result = await ingest_paper(
                db=db,
                project_id=project_id,
                owner_id=ctx.user_id,
                paper=paper,
                embedder=embedder,
                commit=False,
            )
            paper_id = result.paper_id
        await db.execute(
            "INSERT INTO reading_list VALUES (?, ?, ?) ON CONFLICT(paper_id) "
            "DO UPDATE SET status=excluded.status, reason=excluded.reason",
            (paper_id, body.status, body.reason),
        )
        await db.commit()
    return {"paper_id": paper_id, "status": body.status, "reused": row is not None}


class ProjectNote(BaseModel):
    kind: Literal["excerpt", "gap", "feedback", "update", "weekly", "hypothesis", "cell"]
    body: dict


@router.get("/{project_id}/notes")
async def project_notes(project_id: str, ctx: RequestContext = Depends(require_context)):
    async with get_db() as db:
        cur = await db.execute(
            """SELECT n.* FROM project_notes n JOIN projects p USING(project_id)
               WHERE n.project_id=? AND p.owner_id=? ORDER BY n.created_at DESC""",
            (project_id, ctx.user_id),
        )
        return [{**dict(row), "body": json.loads(row["body"])} for row in await cur.fetchall()]


@router.post("/{project_id}/notes", status_code=201)
async def add_note(
    project_id: str, note: ProjectNote, ctx: RequestContext = Depends(require_context)
):
    note_id = uuid.uuid4().hex
    async with get_db() as db:
        cur = await db.execute(
            """INSERT INTO project_notes SELECT ?, project_id, ?, ?, ? FROM projects
                                  WHERE project_id=? AND owner_id=?""",
            (
                note_id,
                note.kind,
                json.dumps(note.body, ensure_ascii=False),
                _now(),
                project_id,
                ctx.user_id,
            ),
        )
        if not cur.rowcount:
            raise HTTPException(404, "项目不可用")
        await db.commit()
    return {"note_id": note_id}
