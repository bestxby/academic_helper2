import hashlib
import json
import uuid
from datetime import UTC, datetime
from pathlib import Path

import aiosqlite
import numpy as np
from pydantic import BaseModel

from app.config import get_settings
from app.retrieval.clients import Embedder
from app.retrieval.pdf_parser import parse_pdf
from app.retrieval.splitter import ChunkBlock, build_abstract_chunks, split_document
from app.retrieval.tokenizer import tokenize_for_index
from app.sources.academic import normalize_arxiv_id, normalize_doi
from app.sources.models import AcademicPaper


class IngestResult(BaseModel):
    paper_id: str
    title: str
    full_text_status: str
    page_count: int
    chunk_count: int
    reused: bool = False
    quality_warning: str | None = None


def _now() -> str:
    return datetime.now(UTC).isoformat()


async def _find_existing_paper(
    db: aiosqlite.Connection,
    project_id: str,
    owner_id: str,
    doi: str | None,
    arxiv_id: str | None,
    doc_hash: str | None,
):
    if doc_hash:
        cur = await db.execute(
            """
            SELECT paper_id, title, full_text_status, document_hash
            FROM papers
            WHERE project_id = ? AND owner_id = ? AND document_hash = ?
            LIMIT 1
            """,
            (project_id, owner_id, doc_hash),
        )
        row = await cur.fetchone()
        if row:
            return row
    if arxiv_id:
        cur = await db.execute(
            """
            SELECT paper_id, title, full_text_status, document_hash
            FROM papers
            WHERE project_id = ? AND owner_id = ? AND arxiv_id = ?
            LIMIT 1
            """,
            (project_id, owner_id, arxiv_id),
        )
        row = await cur.fetchone()
        if row:
            return row
    if doi:
        cur = await db.execute(
            """
            SELECT paper_id, title, full_text_status, document_hash
            FROM papers
            WHERE project_id = ? AND owner_id = ? AND doi = ?
            LIMIT 1
            """,
            (project_id, owner_id, doi),
        )
        row = await cur.fetchone()
        if row:
            return row
    return None


async def ingest_paper(
    db: aiosqlite.Connection,
    project_id: str,
    owner_id: str,
    paper: AcademicPaper,
    embedder: Embedder,
    pdf_path: Path | None = None,
    *,
    commit: bool = True,
) -> IngestResult:
    doi = normalize_doi(paper.doi)
    arxiv_id = normalize_arxiv_id(paper.arxiv_id)
    doc_hash: str | None = None
    if pdf_path and pdf_path.exists():
        doc_hash = hashlib.sha256(pdf_path.read_bytes()).hexdigest()

    existing = await _find_existing_paper(db, project_id, owner_id, doi, arxiv_id, doc_hash)
    if (
        existing
        and existing["full_text_status"] == "full_text"
        and (not doc_hash or existing["document_hash"] == doc_hash)
    ):
        cur = await db.execute(
            "SELECT COUNT(*) AS cnt FROM chunks WHERE paper_id = ?", (existing["paper_id"],)
        )
        cnt_row = await cur.fetchone()
        return IngestResult(
            paper_id=existing["paper_id"],
            title=existing["title"],
            full_text_status=existing["full_text_status"],
            page_count=0,
            chunk_count=int(cnt_row["cnt"]) if cnt_row else 0,
            reused=True,
        )

    paper_id = existing["paper_id"] if existing else f"pap_{uuid.uuid4().hex[:12]}"
    full_text_status = "abstract_only"
    quality_warning: str | None = None
    page_count = 0
    chunks: list[ChunkBlock] = []

    if pdf_path and pdf_path.exists():
        parsed = parse_pdf(pdf_path)
        page_count = parsed.page_count
        doc_hash = parsed.doc_hash
        quality_warning = parsed.quality_warning
        if not parsed.is_scanned and parsed.sections:
            chunks = split_document(paper_id, parsed)
            full_text_status = "full_text"
        else:
            full_text_status = "scanned_fallback"
            chunks = build_abstract_chunks(paper_id, paper.title, paper.abstract)
    else:
        chunks = build_abstract_chunks(paper_id, paper.title, paper.abstract)

    child_chunks = [c for c in chunks if c.level == 1]
    embed_inputs = [f"{c.section}\n{c.content}" if c.section else c.content for c in child_chunks]
    use_vectors = bool(embed_inputs) and get_settings().retrieval_mode == "hybrid"
    vectors = await embedder.embed(embed_inputs) if use_vectors else []
    vec_map = {
        child.chunk_id: np.asarray(vec, dtype=np.float32).tobytes()
        for child, vec in zip(child_chunks if use_vectors else [], vectors, strict=True)
    }

    now = _now()
    if existing:
        await db.execute(
            "INSERT OR IGNORE INTO paper_files SELECT paper_id, document_hash, pdf_path "
            "FROM papers "
            "WHERE paper_id = ? AND document_hash IS NOT NULL AND pdf_path IS NOT NULL",
            (paper_id,),
        )
        await db.execute(
            """
            UPDATE papers
            SET doi = COALESCE(?, doi),
                arxiv_id = COALESCE(?, arxiv_id),
                title = ?,
                authors_json = ?,
                year = COALESCE(?, year),
                venue = CASE WHEN ? != '' THEN ? ELSE venue END,
                source_url = CASE WHEN ? != '' THEN ? ELSE source_url END,
                source_kind = ?,
                abstract = CASE WHEN ? != '' THEN ? ELSE abstract END,
                pdf_path = COALESCE(?, pdf_path),
                full_text_status = ?,
                document_hash = COALESCE(?, document_hash)
            WHERE paper_id = ? AND owner_id = ?
            """,
            (
                doi,
                arxiv_id,
                paper.title,
                json.dumps(paper.authors, ensure_ascii=False),
                paper.year,
                paper.venue,
                paper.venue,
                paper.source_url,
                paper.source_url,
                paper.source_kind,
                paper.abstract,
                paper.abstract,
                str(pdf_path) if pdf_path else None,
                full_text_status,
                doc_hash,
                paper_id,
                owner_id,
            ),
        )
        await db.execute(
            """
            DELETE FROM chunks_fts
            WHERE chunk_id IN (SELECT chunk_id FROM chunks WHERE paper_id = ?)
            """,
            (paper_id,),
        )
        await db.execute("DELETE FROM chunks WHERE paper_id = ?", (paper_id,))
    else:
        await db.execute(
            """
            INSERT INTO papers (
                paper_id, project_id, owner_id, doi, arxiv_id, title, authors_json,
                year, venue, source_url, source_kind, abstract, pdf_path,
                full_text_status, document_hash, created_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                paper_id,
                project_id,
                owner_id,
                doi,
                arxiv_id,
                paper.title,
                json.dumps(paper.authors, ensure_ascii=False),
                paper.year,
                paper.venue,
                paper.source_url,
                paper.source_kind,
                paper.abstract,
                str(pdf_path) if pdf_path else None,
                full_text_status,
                doc_hash,
                now,
            ),
        )

    if doc_hash and pdf_path:
        await db.execute(
            "INSERT OR IGNORE INTO paper_files VALUES (?, ?, ?)",
            (paper_id, doc_hash, str(pdf_path)),
        )

    for c in chunks:
        toks = tokenize_for_index(c.content) if c.level == 1 else ""
        blob = vec_map.get(c.chunk_id)
        await db.execute(
            """
            INSERT INTO chunks (
                chunk_id, paper_id, project_id, owner_id, parent_id, level, ord,
                page_no, section, char_start, char_end, content, tokens_jieba, embedding_blob
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                c.chunk_id,
                paper_id,
                project_id,
                owner_id,
                c.parent_id,
                c.level,
                c.ord,
                c.page_no,
                c.section,
                c.char_start,
                c.char_end,
                c.content,
                toks,
                blob,
            ),
        )
        if c.level == 1 and toks:
            await db.execute(
                """
                INSERT INTO chunks_fts (chunk_id, project_id, owner_id, tokens_jieba)
                VALUES (?, ?, ?, ?)
                """,
                (c.chunk_id, project_id, owner_id, toks),
            )

    if commit:
        await db.commit()
    return IngestResult(
        paper_id=paper_id,
        title=paper.title,
        full_text_status=full_text_status,
        page_count=page_count,
        chunk_count=len(chunks),
        reused=False,
        quality_warning=quality_warning,
    )
