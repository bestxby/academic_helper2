import time

import aiosqlite
import numpy as np
from pydantic import BaseModel, Field

from app.config import get_settings
from app.retrieval.clients import Embedder, Reranker
from app.retrieval.tokenizer import build_fts5_query


class RetrievedEvidence(BaseModel):
    chunk_id: str
    paper_id: str
    parent_id: str | None = None
    page_no: int | None = None
    section: str = ""
    char_start: int = 0
    char_end: int = 0
    quote: str
    context: str
    context_tier: str
    dense_score: float | None = None
    sparse_score: float | None = None
    rrf_score: float = 0.0
    rerank_score: float | None = None
    source_kind: str = "full_text"
    version: str | None = None
    paper_title: str = ""
    paper_year: int | None = None
    doi: str | None = None
    arxiv_id: str | None = None
    source_url: str = ""
    sibling_hits: int = 1


class SearchResponse(BaseModel):
    query: str
    evidences: list[RetrievedEvidence] = Field(default_factory=list)
    timings_ms: dict[str, float] = Field(default_factory=dict)
    rerank_degraded: bool = False


class HybridSearcher:
    def __init__(self, embedder: Embedder, reranker: Reranker | None = None):
        self.embedder = embedder
        self.reranker = reranker

    async def search(
        self,
        db: aiosqlite.Connection,
        query: str,
        project_id: str,
        owner_id: str,
        top_k: int = 8,
        recall_k: int = 30,
        context_budget: int = 6000,
        w_dense: float = 0.5,
        w_sparse: float = 0.5,
        rrf_k: int = 60,
        paper_ids: list[str] | None = None,
        skip_excluded: bool = False,
        year_from: int | None = None,
        year_to: int | None = None,
    ) -> SearchResponse:
        t0 = time.perf_counter()
        timings: dict[str, float] = {}

        selected = paper_ids or []
        marks = ",".join("?" for _ in selected)
        sparse_filter = (
            f" AND chunk_id IN (SELECT chunk_id FROM chunks WHERE paper_id IN ({marks}))"
            if selected
            else ""
        )
        dense_filter = f" AND paper_id IN ({marks})" if selected else ""
        filters = list(selected)
        if year_from is not None or year_to is not None:
            in_window = "SELECT paper_id FROM papers WHERE year BETWEEN ? AND ?"
            filters.extend([year_from or 0, year_to or 9999])
            dense_filter += f" AND paper_id IN ({in_window})"
            sparse_filter += (
                f" AND chunk_id IN (SELECT chunk_id FROM chunks WHERE paper_id IN ({in_window}))"
            )

        if skip_excluded:
            excluded = "SELECT paper_id FROM reading_list WHERE status = 'excluded'"
            dense_filter += f" AND paper_id NOT IN ({excluded})"
            sparse_filter += (
                f" AND chunk_id NOT IN (SELECT chunk_id FROM chunks WHERE paper_id IN ({excluded}))"
            )

        # 1. Sparse FTS5 search
        t_sparse = time.perf_counter()
        fts_query = build_fts5_query(query)
        sparse_hits: list[tuple[str, float]] = []
        if fts_query:
            try:
                cur = await db.execute(
                    f"""
                    SELECT chunk_id, -bm25(chunks_fts) AS s_score
                    FROM chunks_fts
                    WHERE chunks_fts MATCH ? AND project_id = ? AND owner_id = ? {sparse_filter}
                    ORDER BY bm25(chunks_fts) ASC
                    LIMIT ?
                    """,
                    (fts_query, project_id, owner_id, *filters, recall_k),
                )
                rows = await cur.fetchall()
                sparse_hits = [(r["chunk_id"], float(r["s_score"])) for r in rows]
            except aiosqlite.Error:
                sparse_hits = []
        timings["sparse_ms"] = round((time.perf_counter() - t_sparse) * 1000, 2)

        # 2. Dense NumPy exact cosine search
        t_dense = time.perf_counter()
        hybrid = get_settings().retrieval_mode == "hybrid"
        if not hybrid:
            w_sparse = 1.0
        q_vecs = await self.embedder.embed([query]) if hybrid else []
        q_vec = q_vecs[0] if q_vecs else None

        dense_hits: list[tuple[str, float]] = []
        if q_vec is not None:
            cur = await db.execute(
                f"""
                SELECT chunk_id, embedding_blob
                FROM chunks
                WHERE project_id = ? AND owner_id = ? AND level = 1
                  AND embedding_blob IS NOT NULL {dense_filter}
                """,
                (project_id, owner_id, *filters),
            )
            rows = await cur.fetchall()
            if rows:
                chunk_ids = [r["chunk_id"] for r in rows]
                mat = np.vstack(
                    [np.frombuffer(r["embedding_blob"], dtype=np.float32) for r in rows]
                )
                if mat.shape[1] == q_vec.shape[0]:
                    sims = mat @ q_vec
                    k = min(recall_k, len(chunk_ids))
                    top_idx = np.argpartition(-sims, k - 1)[:k]
                    top_idx = top_idx[np.argsort(-sims[top_idx])]
                    dense_hits = [(chunk_ids[int(i)], float(sims[int(i)])) for i in top_idx]
        timings["dense_ms"] = round((time.perf_counter() - t_dense) * 1000, 2)

        if not dense_hits and not sparse_hits:
            timings["total_ms"] = round((time.perf_counter() - t0) * 1000, 2)
            return SearchResponse(query=query, evidences=[], timings_ms=timings)

        # 3. Weighted RRF merge
        dense_rank = {cid: idx + 1 for idx, (cid, _) in enumerate(dense_hits)}
        dense_score_map = dict(dense_hits)
        sparse_rank = {cid: idx + 1 for idx, (cid, _) in enumerate(sparse_hits)}
        sparse_score_map = dict(sparse_hits)

        all_ids = set(dense_rank) | set(sparse_rank)
        rrf_scores: dict[str, float] = {}
        for cid in all_ids:
            score = 0.0
            if cid in dense_rank:
                score += w_dense / (rrf_k + dense_rank[cid])
            if cid in sparse_rank:
                score += w_sparse / (rrf_k + sparse_rank[cid])
            rrf_scores[cid] = score

        merged_ids = sorted(all_ids, key=lambda cid: rrf_scores[cid], reverse=True)
        cand_ids = merged_ids[: max(top_k * 3, 24)]

        # Fetch candidate chunks + paper metadata (enforcing project_id & owner_id)
        placeholders = ",".join("?" for _ in cand_ids)
        cur = await db.execute(
            f"""
            SELECT c.chunk_id, c.paper_id, c.parent_id, c.ord, c.page_no, c.section,
                   c.char_start, c.char_end, c.content,
                   p.title AS paper_title, p.year AS paper_year, p.doi, p.arxiv_id,
                   p.source_url, p.full_text_status, p.document_hash
            FROM chunks c
            JOIN papers p ON c.paper_id = p.paper_id
            WHERE c.project_id = ? AND c.owner_id = ? AND p.project_id = ? AND p.owner_id = ?
              AND c.chunk_id IN ({placeholders})
            """,
            (project_id, owner_id, project_id, owner_id, *cand_ids),
        )
        row_map = {r["chunk_id"]: dict(r) for r in await cur.fetchall()}
        ordered_rows = [row_map[cid] for cid in cand_ids if cid in row_map]

        if not ordered_rows:
            timings["total_ms"] = round((time.perf_counter() - t0) * 1000, 2)
            return SearchResponse(query=query, evidences=[], timings_ms=timings)

        # 4. Rerank with Top-1 retrieval guard and graceful degradation
        t_rerank = time.perf_counter()
        rerank_degraded = False
        rerank_scores: dict[str, float] = {}
        if hybrid and self.reranker is not None and len(ordered_rows) > 1:
            rerank_slice = ordered_rows[:24]
            docs = [
                f"{r['section']}\n{r['content']}" if r["section"] else r["content"]
                for r in rerank_slice
            ]
            scores = await self.reranker.rerank(query, docs, top_n=len(docs))
            if scores is None or len(scores) != len(rerank_slice):
                rerank_degraded = True
            else:
                for r, sc in zip(rerank_slice, scores, strict=True):
                    rerank_scores[r["chunk_id"]] = sc
                top1_id = ordered_rows[0]["chunk_id"]
                reranked_slice = sorted(
                    rerank_slice,
                    key=lambda r: rerank_scores[r["chunk_id"]],
                    reverse=True,
                )
                # Top-1 retrieval guard: prevent reranker from evicting #1 pre-rerank hit
                if len(ordered_rows) > top_k:
                    top_window_ids = {r["chunk_id"] for r in reranked_slice[:top_k]}
                    if top1_id not in top_window_ids:
                        reranked_slice = [ordered_rows[0]] + [
                            r for r in reranked_slice if r["chunk_id"] != top1_id
                        ]
                ordered_rows = reranked_slice + ordered_rows[24:]
        timings["rerank_ms"] = round((time.perf_counter() - t_rerank) * 1000, 2)

        # 5. Deduplicate by parent_id
        deduped: list[dict] = []
        parent_counts: dict[str, int] = {}
        seen_keys: set[str] = set()
        for r in ordered_rows:
            key = r["parent_id"] or r["chunk_id"]
            parent_counts[key] = parent_counts.get(key, 0) + 1
            if key not in seen_keys:
                seen_keys.add(key)
                deduped.append(r)

        selected = deduped[:top_k]

        # Batch fetch parents & neighbors (ord - 1, ord + 1)
        parent_ids = [r["parent_id"] for r in selected if r["parent_id"]]
        parent_map: dict[str, str] = {}
        if parent_ids:
            p_ph = ",".join("?" for _ in parent_ids)
            p_cur = await db.execute(
                f"""
                SELECT chunk_id, content
                FROM chunks
                WHERE project_id = ? AND owner_id = ? AND level = 0 AND chunk_id IN ({p_ph})
                """,
                (project_id, owner_id, *parent_ids),
            )
            parent_map = {pr["chunk_id"]: pr["content"] for pr in await p_cur.fetchall()}

        neighbor_map: dict[tuple[str, int], str] = {}
        paper_ids = list({r["paper_id"] for r in selected})
        if paper_ids:
            pap_ph = ",".join("?" for _ in paper_ids)
            n_cur = await db.execute(
                f"""
                SELECT paper_id, ord, content
                FROM chunks
                WHERE project_id = ? AND owner_id = ? AND level = 1 AND paper_id IN ({pap_ph})
                """,
                (project_id, owner_id, *paper_ids),
            )
            for nr in await n_cur.fetchall():
                neighbor_map[(nr["paper_id"], int(nr["ord"]))] = nr["content"]

        # 6. 3-tier context budget (neighbors -> section/parent -> chunk)
        evidences: list[RetrievedEvidence] = []
        remaining = max(200, context_budget)

        for idx, r in enumerate(selected):
            cid = r["chunk_id"]
            pid = r["parent_id"]
            p_key = pid or cid
            chunk_text = r["content"]
            parent_text = parent_map.get(pid, "") if pid else ""

            prev_text = neighbor_map.get((r["paper_id"], int(r["ord"]) - 1), "")
            next_text = neighbor_map.get((r["paper_id"], int(r["ord"]) + 1), "")
            neighbor_parts = [t for t in (prev_text, chunk_text, next_text) if t]
            neighbors_text = "\n\n".join(neighbor_parts)

            candidates: list[tuple[str, str]] = []
            if neighbors_text and len(neighbors_text) > len(chunk_text):
                candidates.append(("neighbors", neighbors_text))
            if parent_text and len(parent_text) >= len(chunk_text):
                candidates.append(("section", parent_text))
            candidates.append(("chunk", chunk_text))

            chosen_tier: str | None = None
            chosen_ctx: str | None = None
            for tier, ctx in candidates:
                if len(ctx) <= remaining:
                    chosen_tier = tier
                    chosen_ctx = ctx
                    break

            if chosen_ctx is None:
                if idx == 0:
                    chosen_tier = "chunk"
                    chosen_ctx = chunk_text[:remaining]
                else:
                    break

            remaining -= len(chosen_ctx)
            source_kind = "abstract" if r["full_text_status"] != "full_text" else "full_text"
            evidences.append(
                RetrievedEvidence(
                    chunk_id=cid,
                    paper_id=r["paper_id"],
                    version=r["document_hash"],
                    parent_id=pid,
                    page_no=r["page_no"],
                    section=r["section"] or "",
                    char_start=int(r["char_start"]),
                    char_end=int(r["char_end"]),
                    quote=chunk_text,
                    context=chosen_ctx,
                    context_tier=chosen_tier,
                    dense_score=dense_score_map.get(cid),
                    sparse_score=sparse_score_map.get(cid),
                    rrf_score=round(rrf_scores.get(cid, 0.0), 6),
                    rerank_score=rerank_scores.get(cid),
                    source_kind=source_kind,
                    paper_title=r["paper_title"] or "",
                    paper_year=r["paper_year"],
                    doi=r["doi"],
                    arxiv_id=r["arxiv_id"],
                    source_url=r["source_url"] or "",
                    sibling_hits=parent_counts.get(p_key, 1),
                )
            )

        timings["total_ms"] = round((time.perf_counter() - t0) * 1000, 2)
        return SearchResponse(
            query=query,
            evidences=evidences,
            timings_ms=timings,
            rerank_degraded=rerank_degraded,
        )
