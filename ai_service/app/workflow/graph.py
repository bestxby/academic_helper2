import asyncio
import json
import re
import time
from typing import Any

from langgraph.graph import END, START, StateGraph

from app.db import get_db
from app.evidence.verifier import run_two_layer_verification
from app.retrieval.indexer import ingest_paper
from app.retrieval.searcher import HybridSearcher
from app.sources.academic import deduplicate_papers, lookup_crossref
from app.sources.models import AcademicPaper
from app.workflow.prompts import ANALYST_SYSTEM, PLANNER_SYSTEM, REFLECT_SYSTEM, WRITER_SYSTEM
from app.workflow.state import ResearchState, WorkflowDeps

EVIDENCE_REF_RE = re.compile(r"\[(E\d{2,3})\]")

# Calibrated sufficiency weights S(t) = alpha*R + beta*C + gamma*E and abstention gates
# Calibrated from Run 1 empirical separation: answerable R in [0.86, 0.99], unanswerable R <= 0.74
ALPHA_R = 0.35
BETA_C = 0.40
GAMMA_E = 0.25
SUFFICIENCY_THRESHOLD = 0.72
RERANK_MIN_KEEP = 0.45
MIN_RELEVANCE_RERANKED = 0.78
MIN_RELEVANCE_FALLBACK = 0.30
MIN_SCORE_FOR_ANSWER = 0.55


def _norm_query(q: str) -> str:
    return " ".join(q.strip().lower().split())


def default_plan(query: str) -> tuple[list[str], list[str]]:
    clean = query.strip()
    sub_qs = [
        f"{clean} 的核心研究问题与主流技术路线是什么？",
        f"{clean} 代表性方法在实验基准与关键指标上的对比表现如何？",
        f"{clean} 当前存在的主要局限性与潜在研究空白是什么？",
    ]
    return sub_qs, [clean]


def _compute_sufficiency(
    sub_questions: list[str],
    evidences: list[dict[str, Any]],
    candidate_claims: list[dict[str, Any]],
    llm_missing_gaps: list[str],
) -> tuple[dict[str, Any], list[str]]:
    if not evidences:
        gaps = list(sub_questions) if sub_questions else ["未检索到相关学术证据"]
        return (
            {
                "relevance_r": 0.0,
                "coverage_c": 0.0,
                "credibility_e": 0.0,
                "score_s": 0.0,
                "covered_sub_questions": [],
                "total_sub_questions": len(sub_questions),
            },
            gaps,
        )

    # R(t): mean of top-5 normalized retrieval/rerank scores
    rel_scores: list[float] = []
    for ev in evidences[:5]:
        if ev.get("rerank_score") is not None:
            rel_scores.append(max(0.0, min(1.0, float(ev["rerank_score"]))))
        elif ev.get("dense_score") is not None:
            rel_scores.append(max(0.0, min(1.0, float(ev["dense_score"]))))
        else:
            rel_scores.append(min(1.0, float(ev.get("rrf_score", 0.0)) * 30.0))
    r_score = sum(rel_scores) / len(rel_scores) if rel_scores else 0.0

    # C(t): sub-question coverage from grounded claims
    total_sq = max(1, len(sub_questions))
    valid_eids = {ev["evidence_id"] for ev in evidences}
    covered_idx: set[int] = set()
    for claim in candidate_claims:
        c_eids = [eid for eid in claim.get("evidence_ids", []) if eid in valid_eids]
        idx = claim.get("sub_question_idx")
        if c_eids and isinstance(idx, int) and 0 <= idx < len(sub_questions):
            covered_idx.add(idx)
    c_score = len(covered_idx) / total_sq if sub_questions else (1.0 if evidences else 0.0)

    # E(t): evidence credibility (full_text=1.0, DOI/arXiv abstract=0.7, other=0.45)
    cred_scores: list[float] = []
    for ev in evidences[:10]:
        if ev.get("source_kind") == "full_text":
            cred_scores.append(1.0)
        elif ev.get("doi") or ev.get("arxiv_id"):
            cred_scores.append(0.7)
        else:
            cred_scores.append(0.45)
    e_score = sum(cred_scores) / len(cred_scores) if cred_scores else 0.0

    score_s = round(ALPHA_R * r_score + BETA_C * c_score + GAMMA_E * e_score, 4)

    missing_gaps: list[str] = []
    for idx, sq in enumerate(sub_questions):
        if idx not in covered_idx:
            missing_gaps.append(sq)
    for g in llm_missing_gaps:
        g_clean = str(g).strip()
        if g_clean and g_clean not in missing_gaps:
            missing_gaps.append(g_clean)

    metrics = {
        "relevance_r": round(r_score, 4),
        "coverage_c": round(c_score, 4),
        "credibility_e": round(e_score, 4),
        "score_s": score_s,
        "covered_sub_questions": sorted(covered_idx),
        "total_sub_questions": len(sub_questions),
    }
    return metrics, missing_gaps


def _build_references_and_bibtex(
    report_markdown: str,
    evidences: list[dict[str, Any]],
    papers: list[dict[str, Any]],
) -> tuple[dict[str, Any], list[str], str, str]:
    ev_map = {ev["evidence_id"]: ev for ev in evidences}
    paper_map = {p["paper_id"]: p for p in papers if p.get("paper_id")}

    cited_ids_ordered: list[str] = []
    seen: set[str] = set()
    invalid_citations: list[str] = []
    for match in EVIDENCE_REF_RE.finditer(report_markdown):
        eid = match.group(1)
        if eid not in ev_map:
            if eid not in invalid_citations:
                invalid_citations.append(eid)
            continue
        if eid not in seen:
            seen.add(eid)
            cited_ids_ordered.append(eid)

    # If writer omitted inline tags, still preserve top evidences in citation_map for inspection
    reference_eids = cited_ids_ordered or [ev["evidence_id"] for ev in evidences[:10]]
    citation_map: dict[str, Any] = {}
    unique_papers: list[dict[str, Any]] = []
    seen_papers: set[str] = set()

    for eid in reference_eids:
        ev = ev_map[eid]
        p = paper_map.get(ev["paper_id"], {})
        citation_map[eid] = {
            "evidence_id": eid,
            "paper_id": ev["paper_id"],
            "title": ev.get("paper_title") or p.get("title", ""),
            "authors": p.get("authors", []),
            "year": ev.get("paper_year") or p.get("year"),
            "venue": p.get("venue", ""),
            "doi": ev.get("doi") or p.get("doi"),
            "arxiv_id": ev.get("arxiv_id") or p.get("arxiv_id"),
            "source_url": ev.get("source_url") or p.get("source_url", ""),
            "page_no": ev.get("page_no"),
            "version": ev.get("version"),
            "section": ev.get("section", ""),
            "char_start": ev.get("char_start", 0),
            "char_end": ev.get("char_end", 0),
            "source_kind": ev.get("source_kind", "abstract"),
        }
        if ev["paper_id"] not in seen_papers:
            seen_papers.add(ev["paper_id"])
            unique_papers.append(citation_map[eid])

    ref_lines = ["\n\n## 参考资料（基于真实元数据生成）"]
    bib_entries: list[str] = []
    for idx, p in enumerate(unique_papers, 1):
        authors = ", ".join(p["authors"][:5]) if p["authors"] else "Unknown Authors"
        year = p["year"] or "n.d."
        venue = p["venue"] or ("arXiv" if p["arxiv_id"] else "Academic Source")
        ident_parts = []
        if p["doi"]:
            ident_parts.append(f"DOI: {p['doi']}")
        if p["arxiv_id"]:
            ident_parts.append(f"arXiv:{p['arxiv_id']}")
        if p["source_url"]:
            ident_parts.append(p["source_url"])
        ident_str = " | ".join(ident_parts)
        ref_lines.append(
            f"{idx}. {authors} ({year}). **{p['title']}**. *{venue}*. {ident_str}".strip()
        )

        key = f"ref{idx}"
        bib_fields = [
            f"  title = {{{p['title']}}}",
            f"  author = {{{' and '.join(p['authors']) if p['authors'] else 'Unknown'}}}",
            f"  year = {{{year}}}",
        ]
        if p["venue"]:
            bib_fields.append(f"  journal = {{{p['venue']}}}")
        if p["doi"]:
            bib_fields.append(f"  doi = {{{p['doi']}}}")
        if p["arxiv_id"]:
            bib_fields.append(f"  eprint = {{{p['arxiv_id']}}}")
        if p["source_url"]:
            bib_fields.append(f"  url = {{{p['source_url']}}}")
        bib_entries.append("@article{" + key + ",\n" + ",\n".join(bib_fields) + "\n}")

    return citation_map, invalid_citations, "\n".join(ref_lines), "\n\n".join(bib_entries)


async def _localize_narrative(values, llm):
    """Translate generated prose before verification; retain source data and identifiers."""
    pending = list(
        dict.fromkeys(
            v
            for v in values
            if isinstance(v, str)
            and (len(re.findall(r"[a-zA-Z]{3,}", v)) >= 4 or re.search(r"\bperformance\b", v, re.I))
        )
    )
    if not pending:
        return {}, 0
    try:
        data, response = await llm.chat_json(
            "你是专业英译中译者。逐项翻译为完整流畅的中文。只保留专有名词、缩写和原论文题名。"
            "普通英文名词和整段英文从句必须全部翻译。performance=性能，keyword search=关键词检索，"
            "original phrase=原始短语，paraphrased query=改写后的查询，fixture=测试样例。"
            "示例：Keyword search reliably finds the original phrase [E01]. "
            "译为：关键词检索能够可靠地找到原始短语 [E01]。"
            "保持数字、单位、否定、适用条件、Markdown 格式、引文编号及 HTML 注释。"
            '只返回 {"translations": ["译文", ...]}，数量与顺序必须一致。',
            json.dumps(pending, ensure_ascii=False),
            temperature=0,
            max_tokens=3500,
        )
        translated = data.get("translations", [])
        if not isinstance(translated, list) or len(translated) != len(pending):
            return {}, response.total_tokens
        result = {}
        anchors = r"\[E\d+\]|<!--C\d+-->|\d+(?:\.\d+)?%?"
        for old, new in zip(pending, translated, strict=True):
            if (
                isinstance(new, str)
                and re.search(r"[\u4e00-\u9fff]", new)
                and sorted(re.findall(anchors, old)) == sorted(re.findall(anchors, new))
            ):
                result[old] = new
        return result, response.total_tokens
    except Exception:
        return {}, 0


def build_research_graph(deps: WorkflowDeps):
    async def router_node(state: ResearchState) -> dict[str, Any]:
        if await deps.is_cancelled():
            return {"cancelled": True, "stop_reason": "user_cancelled", "decision": "abstain"}
        t0 = time.perf_counter()
        mode = state.get("mode", "deep")
        max_iter = 0 if mode == "fast" else min(max(int(state.get("max_iterations", 2)), 0), 3)
        max_pdfs = 0 if mode == "fast" else min(max(int(state.get("max_pdfs", 5)), 0), 8)
        out = {
            "max_iterations": max_iter,
            "max_pdfs": max_pdfs,
            "iteration": 0,
            "used_queries": [],
            "papers": [],
            "evidences": [],
            "source_errors": [],
            "pdfs_ingested": 0,
            "total_tokens": 0,
            "cancelled": False,
        }
        await deps.emit_event(
            "route.selected",
            "router",
            {"mode": mode, "max_iterations": max_iter, "max_pdfs": max_pdfs},
        )
        await deps.record_span(
            "router",
            {"query": state["query"], "mode": mode},
            {"max_iterations": max_iter, "max_pdfs": max_pdfs},
            int((time.perf_counter() - t0) * 1000),
            0,
            None,
            deps.llm.model,
        )
        return out

    async def planner_node(state: ResearchState) -> dict[str, Any]:
        if await deps.is_cancelled():
            return {"cancelled": True, "stop_reason": "user_cancelled", "decision": "abstain"}
        t0 = time.perf_counter()
        year_hint = ""
        if state.get("year_from") or state.get("year_to"):
            y_from = state.get("year_from") or "不限"
            y_to = state.get("year_to") or "至今"
            year_hint = f"\n时间范围：{y_from} - {y_to}"
        user_prompt = f"研究主题：{state['query']}{year_hint}"

        tokens = 0
        error: str | None = None
        confirmed = state.get("scope", {}).get("sub_questions", [])
        if confirmed:
            sub_qs, queries = confirmed, list(confirmed)
        else:
            try:
                data, resp = await deps.llm.chat_json(PLANNER_SYSTEM, user_prompt, temperature=0.1)
                tokens = resp.total_tokens
                sub_qs = [str(q).strip() for q in data.get("sub_questions", []) if str(q).strip()][
                    :5
                ]
                queries = [
                    str(q).strip() for q in data.get("search_queries", []) if str(q).strip()
                ][:4]
                if not sub_qs or not queries:
                    raise ValueError("Planner returned empty sub_questions or search_queries")
            except Exception as exc:
                error = f"{type(exc).__name__}: {exc}"
                sub_qs, queries = default_plan(state["query"])

        await deps.emit_event(
            "plan.ready",
            "planner",
            {"sub_questions": sub_qs, "search_queries": queries, "degraded": error is not None},
        )
        await deps.record_span(
            "planner",
            {"query": state["query"]},
            {"sub_questions": sub_qs, "search_queries": queries},
            int((time.perf_counter() - t0) * 1000),
            tokens,
            error,
            deps.llm.model,
        )
        return {
            "sub_questions": sub_qs,
            "search_queries": queries,
            "pending_queries": queries,
            "total_tokens": state.get("total_tokens", 0) + tokens,
        }

    async def retriever_node(state: ResearchState) -> dict[str, Any]:
        if await deps.is_cancelled():
            return {"cancelled": True, "stop_reason": "user_cancelled", "decision": "abstain"}
        t0 = time.perf_counter()
        iteration = state.get("iteration", 0)
        pending = list(state.get("pending_queries") or state.get("search_queries") or [])
        used_norm = {_norm_query(q) for q in state.get("used_queries", [])}
        active_queries = [q for q in pending if _norm_query(q) not in used_norm]
        if not active_queries and iteration == 0:
            active_queries = [state["query"]]

        await deps.emit_event(
            "retrieval.started",
            "retriever",
            {"iteration": iteration, "queries": active_queries},
        )

        # 1. Online academic search across active queries
        online_papers: list[AcademicPaper] = []
        source_errors = list(state.get("source_errors", []))
        search_tasks = [
            deps.search_online(q, 8, state.get("year_from"), state.get("year_to"))
            for q in active_queries[:5]
            if not (
                state.get("scope", {}).get("project_only")
                or state.get("scope", {}).get("paper_ids")
            )
        ]
        if search_tasks:
            search_results = await asyncio.gather(*search_tasks, return_exceptions=True)
            for res in search_results:
                if isinstance(res, Exception):
                    source_errors.append(f"online_search: {type(res).__name__}: {res}")
                else:
                    papers_batch, errs_batch = res
                    online_papers.extend(papers_batch)
                    source_errors.extend(errs_batch)

        deduped_online = deduplicate_papers(online_papers)

        # 2. Ingest top online papers (with open-access PDFs up to max_pdfs in deep mode)
        pdfs_ingested = int(state.get("pdfs_ingested", 0))
        max_pdfs = int(state.get("max_pdfs", 0))
        papers_by_id: dict[str, dict[str, Any]] = {
            p["paper_id"]: dict(p) for p in state.get("papers", []) if p.get("paper_id")
        }

        async with get_db(deps.db_path) as db:
            for paper in deduped_online[:12]:
                if await deps.is_cancelled():
                    return {
                        "cancelled": True,
                        "stop_reason": "user_cancelled",
                        "decision": "abstain",
                    }
                pdf_path = None
                if paper.pdf_url and pdfs_ingested < max_pdfs:
                    try:
                        key = paper.arxiv_id or paper.doi or paper.title
                        pdf_path = await deps.download_pdf_fn(
                            paper.pdf_url, deps.pdf_cache_dir, key
                        )
                        pdfs_ingested += 1
                    except Exception as dl_err:
                        source_errors.append(
                            f"pdf_download({paper.title[:40]}): {type(dl_err).__name__}: {dl_err}"
                        )
                        pdf_path = None
                try:
                    ing = await ingest_paper(
                        db=db,
                        project_id=state["project_id"],
                        owner_id=state["owner_id"],
                        paper=paper,
                        embedder=deps.embedder,
                        pdf_path=pdf_path,
                    )
                    papers_by_id[ing.paper_id] = {
                        "paper_id": ing.paper_id,
                        "title": paper.title,
                        "authors": paper.authors,
                        "year": paper.year,
                        "venue": paper.venue,
                        "doi": paper.doi,
                        "arxiv_id": paper.arxiv_id,
                        "source_url": paper.source_url,
                        "full_text_status": ing.full_text_status,
                        "citation_count": paper.citation_count,
                    }
                except Exception as ing_err:
                    source_errors.append(f"ingest: {type(ing_err).__name__}: {ing_err}")

            # 3. Hybrid search over unified project library (local uploads + newly ingested papers)
            searcher = HybridSearcher(embedder=deps.embedder, reranker=deps.reranker)
            existing_ev = list(state.get("evidences", []))
            ev_by_chunk: dict[str, dict[str, Any]] = {
                ev["chunk_id"]: dict(ev) for ev in existing_ev
            }
            before_count = len(ev_by_chunk)

            retrieval_queries = list(active_queries)
            if (
                iteration == 0
                and not state.get("scope", {}).get("sub_questions")
                and state["query"] not in retrieval_queries
            ):
                retrieval_queries.insert(0, state["query"])

            selected_ids = list(dict.fromkeys(state.get("scope", {}).get("paper_ids", [])))
            requests = [(q, selected_ids) for q in retrieval_queries[:5]]
            if selected_ids and retrieval_queries:
                # Give each selected paper a chance to contribute, even when
                # another paper dominates the combined top-k retrieval.
                requests.extend((retrieval_queries[0], [pid]) for pid in selected_ids)
            for rq, restricted_ids in requests:
                sr = await searcher.search(
                    db=db,
                    query=rq,
                    project_id=state["project_id"],
                    owner_id=state["owner_id"],
                    top_k=6,
                    context_budget=5000,
                    paper_ids=restricted_ids,
                    skip_excluded=True,
                    year_from=state.get("year_from"),
                    year_to=state.get("year_to"),
                )
                for ev in sr.evidences:
                    d = ev.model_dump()
                    cid = d["chunk_id"]
                    cur_score = d.get("rerank_score") or d.get("rrf_score", 0)
                    prev_score = (
                        ev_by_chunk[cid].get("rerank_score") or ev_by_chunk[cid].get("rrf_score", 0)
                        if cid in ev_by_chunk
                        else -1.0
                    )
                    if cid not in ev_by_chunk or cur_score > prev_score:
                        ev_by_chunk[cid] = d

            # Backfill metadata for any previously uploaded local papers matched in evidences
            missing_pids = [
                ev["paper_id"] for ev in ev_by_chunk.values() if ev["paper_id"] not in papers_by_id
            ]
            missing_pids = list(set(missing_pids).union(set(selected_ids) - papers_by_id.keys()))
            if missing_pids:
                ph = ",".join("?" for _ in missing_pids)
                cur = await db.execute(
                    f"""
                    SELECT paper_id, title, authors_json, year, venue, doi, arxiv_id,
                           source_url, full_text_status
                    FROM papers
                    WHERE project_id = ? AND owner_id = ? AND paper_id IN ({ph})
                    """,
                    (state["project_id"], state["owner_id"], *missing_pids),
                )
                import json

                for r in await cur.fetchall():
                    papers_by_id[r["paper_id"]] = {
                        "paper_id": r["paper_id"],
                        "title": r["title"],
                        "authors": json.loads(r["authors_json"] or "[]"),
                        "year": r["year"],
                        "venue": r["venue"] or "",
                        "doi": r["doi"],
                        "arxiv_id": r["arxiv_id"],
                        "source_url": r["source_url"] or "",
                        "full_text_status": r["full_text_status"],
                    }

        # Filter out clearly irrelevant chunks when cross-encoder reranker scores are available
        filtered_ev = [
            ev
            for ev in ev_by_chunk.values()
            if ev.get("rerank_score") is None or float(ev["rerank_score"]) >= RERANK_MIN_KEEP
        ]
        ranked_ev = sorted(
            filtered_ev,
            key=lambda x: (
                x.get("rerank_score") if x.get("rerank_score") is not None else -1.0,
                x.get("rrf_score", 0.0),
            ),
            reverse=True,
        )
        if selected_ids:
            representatives = {}
            for item in ranked_ev:
                representatives.setdefault(item["paper_id"], item)
            ranked_ev = [
                *representatives.values(),
                *(item for item in ranked_ev if item is not representatives[item["paper_id"]]),
            ]
        ranked_ev = ranked_ev[:16]

        # Assign stable sequential E01..E16 labels
        final_evidences: list[dict[str, Any]] = []
        for idx, ev in enumerate(ranked_ev, 1):
            ev_copy = dict(ev)
            ev_copy["evidence_id"] = f"E{idx:02d}"
            final_evidences.append(ev_copy)

        new_count = max(0, len(ev_by_chunk) - before_count)
        updated_used = list(state.get("used_queries", [])) + [
            q for q in active_queries if _norm_query(q) not in used_norm
        ]

        await deps.emit_event(
            "evidence.updated",
            "retriever",
            {
                "iteration": iteration,
                "papers_count": len(papers_by_id),
                "evidences_count": len(final_evidences),
                "new_evidence_count": new_count,
                "pdfs_ingested": pdfs_ingested,
                "source_errors": source_errors[-5:],
            },
        )
        await deps.record_span(
            "retriever",
            {"iteration": iteration, "queries": active_queries},
            {
                "papers_count": len(papers_by_id),
                "evidences_count": len(final_evidences),
                "new_evidence_count": new_count,
            },
            int((time.perf_counter() - t0) * 1000),
            0,
            None,
            deps.llm.model,
        )
        return {
            "papers": list(papers_by_id.values()),
            "evidences": final_evidences,
            "used_queries": updated_used,
            "pending_queries": [],
            "source_errors": source_errors,
            "pdfs_ingested": pdfs_ingested,
            "new_evidence_last_round": new_count,
        }

    async def analyst_node(state: ResearchState) -> dict[str, Any]:
        if await deps.is_cancelled():
            return {"cancelled": True, "stop_reason": "user_cancelled", "decision": "abstain"}
        t0 = time.perf_counter()
        evidences = state.get("evidences", [])
        if not evidences or state.get("decision") == "abstain":
            await deps.record_span(
                "analyst",
                {"evidences": 0},
                {"matrix_rows": 0, "candidate_claims": 0},
                int((time.perf_counter() - t0) * 1000),
                0,
                None,
                deps.llm.model,
            )
            return {
                "matrix_rows": [],
                "candidate_claims": [],
                "missing_gaps": list(state.get("sub_questions", [])),
            }

        valid_eids = {ev["evidence_id"] for ev in evidences}
        sq_block = "\n".join(f"[{i}] {q}" for i, q in enumerate(state.get("sub_questions", [])))
        ev_block = "\n\n".join(
            f"[{ev['evidence_id']}] 《{ev.get('paper_title', '')}》"
            f"({ev.get('paper_year') or 'n.d.'}, {ev.get('source_kind')}, "
            f"p.{ev.get('page_no') or '-'}, sec={ev.get('section') or '-'})\n"
            f"{ev.get('context', ev.get('quote', ''))[:650]}"
            for ev in evidences[:12]
        )
        user_prompt = (
            f"研究主题：{state['query']}\n\n研究子问题：\n{sq_block}\n\n已检索证据：\n{ev_block}"
        )

        tokens = 0
        error: str | None = None
        matrix_rows: list[dict[str, Any]] = []
        candidate_claims: list[dict[str, Any]] = []
        missing_gaps: list[str] = []

        try:
            data, resp = await deps.llm.chat_json(
                ANALYST_SYSTEM, user_prompt, temperature=0.1, max_tokens=2000
            )
            tokens = resp.total_tokens
            for row in data.get("matrix_rows", []):
                eids = [eid for eid in row.get("evidence_ids", []) if eid in valid_eids]
                if eids and row.get("paper_title"):
                    matrix_rows.append({**row, "evidence_ids": eids})
            for idx, claim in enumerate(data.get("candidate_claims", []), 1):
                eids = [eid for eid in claim.get("evidence_ids", []) if eid in valid_eids]
                text = str(claim.get("text", "")).strip()
                if eids and text:
                    candidate_claims.append(
                        {
                            "claim_id": str(claim.get("claim_id") or f"C{idx:02d}"),
                            "text": text,
                            "evidence_ids": eids,
                            "sub_question_idx": claim.get("sub_question_idx", 0),
                        }
                    )
            missing_gaps = [str(g).strip() for g in data.get("missing_gaps", []) if str(g).strip()]
        except Exception as exc:
            error = f"{type(exc).__name__}: {exc}"
            # Deterministic fallback from retrieved evidences
            for idx, ev in enumerate(evidences[:6], 1):
                matrix_rows.append(
                    {
                        "paper_title": ev.get("paper_title") or "Untitled Paper",
                        "year": ev.get("paper_year"),
                        "method": ev.get("quote", "")[:140],
                        "dataset_or_scenario": "见原文",
                        "key_metrics": "未披露",
                        "limitations": "未披露",
                        "evidence_ids": [ev["evidence_id"]],
                    }
                )
                candidate_claims.append(
                    {
                        "claim_id": f"C{idx:02d}",
                        "text": ev.get("quote", "")[:180],
                        "evidence_ids": [ev["evidence_id"]],
                        "sub_question_idx": (idx - 1) % max(1, len(state.get("sub_questions", []))),
                    }
                )

        if not error:
            fields = ("method", "dataset_or_scenario", "key_metrics", "limitations")
            values = [row.get(field) for row in matrix_rows for field in fields]
            values.extend([claim["text"] for claim in candidate_claims] + missing_gaps)
            localized, used = await _localize_narrative(values, deps.llm)
            tokens += used
            for row in matrix_rows:
                for field in fields:
                    if isinstance(row.get(field), str) and row[field] in localized:
                        row[field] = localized[row[field]]
            for claim in candidate_claims:
                claim["text"] = localized.get(claim["text"], claim["text"])
            missing_gaps = [localized.get(gap, gap) for gap in missing_gaps]

        selected_ids = state.get("scope", {}).get("paper_ids", [])
        if selected_ids:
            papers = {p["paper_id"]: p for p in state.get("papers", [])}
            ev_by_id = {e["evidence_id"]: e for e in evidences}
            scoped_rows = []
            for pid in selected_ids:
                paper = papers.get(pid, {})
                row = next(
                    (
                        r
                        for r in matrix_rows
                        if any(
                            ev_by_id[e]["paper_id"] == pid
                            for e in r["evidence_ids"]
                            if e in ev_by_id
                        )
                        and (
                            r.get("paper_title") == paper.get("title")
                            or all(
                                ev_by_id[e]["paper_id"] == pid
                                for e in r["evidence_ids"]
                                if e in ev_by_id
                            )
                        )
                    ),
                    None,
                )
                if row:
                    scoped_rows.append({**row, "paper_title": paper.get("title"), "paper_id": pid})
                else:
                    scoped_rows.append(
                        {
                            "paper_title": paper.get("title", pid),
                            "year": paper.get("year"),
                            "paper_id": pid,
                            "limitations": "当前材料不足，尚待核对原文。",
                            "evidence_ids": [],
                        }
                    )
            matrix_rows = scoped_rows

        await deps.emit_event("analysis.ready", "analyst", {"matrix_rows": len(matrix_rows)})
        await deps.record_span(
            "analyst",
            {"evidences": len(evidences)},
            {
                "matrix_rows": len(matrix_rows),
                "candidate_claims": len(candidate_claims),
                "missing_gaps": missing_gaps,
            },
            int((time.perf_counter() - t0) * 1000),
            tokens,
            error,
            deps.llm.model,
        )
        return {
            "matrix_rows": matrix_rows,
            "candidate_claims": candidate_claims,
            "missing_gaps": missing_gaps,
            "total_tokens": state.get("total_tokens", 0) + tokens,
        }

    async def judge_node(state: ResearchState) -> dict[str, Any]:
        if await deps.is_cancelled():
            return {"cancelled": True, "stop_reason": "user_cancelled", "decision": "abstain"}
        t0 = time.perf_counter()
        sub_qs = state.get("sub_questions", [])
        evidences = state.get("evidences", [])
        claims = state.get("candidate_claims", [])
        llm_gaps = state.get("missing_gaps", [])
        iteration = int(state.get("iteration", 0))
        max_iter = int(state.get("max_iterations", 2))
        new_ev = int(state.get("new_evidence_last_round", 0))

        metrics, missing_gaps = _compute_sufficiency(sub_qs, evidences, claims, llm_gaps)

        # Hard deterministic stop, low-relevance abstention, & early-stopping guards
        has_rerank = any(ev.get("rerank_score") is not None for ev in evidences)
        min_rel = MIN_RELEVANCE_RERANKED if has_rerank else MIN_RELEVANCE_FALLBACK
        low_relevance = (
            metrics["relevance_r"] < min_rel or metrics["score_s"] < MIN_SCORE_FOR_ANSWER
        )
        if not evidences:
            if iteration < max_iter:
                decision = "reflect"
                stop_reason = "empty_evidence_retry"
                reason = "当前未检索到高相关学术证据，将调整检索词进行补搜。"
            else:
                decision = "abstain"
                stop_reason = "no_evidence"
                reason = "多轮检索后仍无可用学术证据，停止生成并如实拒答。"
        elif iteration >= max_iter:
            if low_relevance:
                decision = "abstain"
                stop_reason = "insufficient_relevance"
                reason = (
                    f"已达最大补搜轮次（{max_iter}），"
                    f"但证据相关性 R={metrics['relevance_r']:.2f} / "
                    f"充分度 S={metrics['score_s']:.2f} 仍低于可信阈值，停止生成并如实拒答。"
                )
            else:
                decision = "write"
                stop_reason = "max_iterations_reached"
                reason = f"已达到最大补搜轮次上限（{max_iter}），基于现有证据进入报告生成。"
        elif iteration > 0 and new_ev == 0:
            if low_relevance:
                decision = "abstain"
                stop_reason = "insufficient_relevance"
                reason = (
                    f"补搜未获得新增证据且相关性不足（R={metrics['relevance_r']:.2f}, "
                    f"S={metrics['score_s']:.2f}），停止生成并如实拒答。"
                )
            else:
                decision = "write"
                stop_reason = "no_new_evidence"
                reason = "本轮补搜未获得新增证据，避免无效循环，直接进入报告生成。"
        elif (
            not low_relevance
            and metrics["score_s"] >= SUFFICIENCY_THRESHOLD
            and (not missing_gaps or metrics["coverage_c"] >= 0.99)
        ):
            decision = "write"
            stop_reason = "sufficient_evidence"
            reason = f"证据充分度 S={metrics['score_s']:.2f} 达标且子问题全覆盖，进入写作。"
        else:
            decision = "reflect"
            stop_reason = "insufficient_evidence"
            reason = (
                f"证据充分度 S={metrics['score_s']:.2f}（相关性 R={metrics['relevance_r']:.2f}, "
                f"覆盖率 C={metrics['coverage_c']:.2f}），存在 {len(missing_gaps)} 项缺口，"
                f"触发反思补搜。"
            )

        metrics["decision"] = decision
        metrics["decision_reason"] = reason
        metrics["iteration"] = iteration
        metrics["remaining_iterations"] = max(0, max_iter - iteration)

        await deps.emit_event(
            "decision.made",
            "judge",
            {
                "decision": decision,
                "reason": reason,
                "stop_reason": stop_reason,
                "sufficiency": metrics,
                "missing_gaps": missing_gaps[:5],
            },
        )
        await deps.record_span(
            "judge",
            {"iteration": iteration, "evidences": len(evidences)},
            {"decision": decision, "stop_reason": stop_reason, "sufficiency": metrics},
            int((time.perf_counter() - t0) * 1000),
            0,
            None,
            deps.llm.model,
        )
        return {
            "sufficiency": metrics,
            "missing_gaps": missing_gaps,
            "decision": decision,
            "stop_reason": stop_reason,
        }

    async def reflect_node(state: ResearchState) -> dict[str, Any]:
        if await deps.is_cancelled():
            return {"cancelled": True, "stop_reason": "user_cancelled", "decision": "abstain"}
        t0 = time.perf_counter()
        gaps = state.get("missing_gaps", [])
        used = list(state.get("used_queries", []))
        used_norm = {_norm_query(q) for q in used}
        user_prompt = (
            f"研究主题：{state['query']}\n"
            f"原始子问题：{state.get('sub_questions', [])}\n"
            f"当前证据缺口：{gaps}\n"
            f"已使用过的检索词：{used}"
        )

        tokens = 0
        error: str | None = None
        new_queries: list[str] = []
        reasoning = ""
        try:
            data, resp = await deps.llm.chat_json(REFLECT_SYSTEM, user_prompt, temperature=0.2)
            tokens = resp.total_tokens
            reasoning = str(data.get("reasoning", "")).strip()
            for q in data.get("supplementary_queries", []):
                q_str = str(q).strip()
                if q_str and _norm_query(q_str) not in used_norm:
                    new_queries.append(q_str)
                    used_norm.add(_norm_query(q_str))
        except Exception as exc:
            error = f"{type(exc).__name__}: {exc}"

        next_iter = int(state.get("iteration", 0)) + 1
        if not new_queries:
            # Duplicate-query stop guard
            await deps.emit_event(
                "decision.made",
                "reflect",
                {
                    "decision": "write",
                    "reason": "未生成新的非重复补搜检索词，触发去重止停并进入写作。",
                    "stop_reason": "duplicate_query",
                },
            )
            await deps.record_span(
                "reflect",
                {"gaps": gaps},
                {"supplementary_queries": [], "stop_reason": "duplicate_query"},
                int((time.perf_counter() - t0) * 1000),
                tokens,
                error,
                deps.llm.model,
            )
            return {
                "iteration": next_iter,
                "pending_queries": [],
                "decision": "write" if state.get("evidences") else "abstain",
                "stop_reason": "duplicate_query",
                "total_tokens": state.get("total_tokens", 0) + tokens,
            }

        await deps.emit_event(
            "reflect.planned",
            "reflect",
            {
                "iteration": next_iter,
                "reasoning": reasoning,
                "supplementary_queries": new_queries[:3],
            },
        )
        await deps.record_span(
            "reflect",
            {"gaps": gaps},
            {"supplementary_queries": new_queries[:3], "reasoning": reasoning},
            int((time.perf_counter() - t0) * 1000),
            tokens,
            error,
            deps.llm.model,
        )
        return {
            "iteration": next_iter,
            "pending_queries": new_queries[:3],
            "decision": "retrieve",
            "total_tokens": state.get("total_tokens", 0) + tokens,
        }

    async def writer_node(state: ResearchState) -> dict[str, Any]:
        t0 = time.perf_counter()
        evidences = state.get("evidences", [])
        papers = state.get("papers", [])

        if state.get("cancelled"):
            return {
                "report_markdown": "# 任务已取消\n\n用户主动取消了本次科研调研任务。",
                "citation_map": {},
                "references_bibtex": "",
                "invalid_citations": [],
            }

        if not evidences or state.get("decision") == "abstain":
            errs = state.get("source_errors", [])
            err_md = (
                "\n".join(f"- {e}" for e in errs[:5])
                if errs
                else "- 无外部报错，高相关学术证据不足"
            )
            suff = state.get("sufficiency") or {}
            rel_note = (
                f"（最高证据相关性 R={suff.get('relevance_r', 0.0):.2f}，"
                f"充分度 S={suff.get('score_s', 0.0):.2f}）"
                if suff
                else ""
            )
            abstain_md = (
                f"# 科研调研结果：证据不足（已拒答）\n\n"
                f"**研究主题**：{state['query']}\n\n"
                f"系统已尝试检索词：{', '.join(state.get('used_queries', [])) or state['query']}，"
                f"但未检索到高相关性、可验证的学术文献或项目库原文证据{rel_note}。"
                f"依据可信科研原则，系统拒绝编造文献与结论。\n\n"
                f"## 检索诊断\n{err_md}\n\n"
                f"## 建议操作\n1. 尝试换用英文核心术语或放宽年份范围；\n"
                f"2. 在当前项目文献库上传相关 PDF 论文后重新发起深度调研。"
            )
            await deps.emit_event(
                "artifact.ready",
                "writer",
                {"abstained": True, "evidences_count": 0, "stop_reason": state.get("stop_reason")},
            )
            await deps.record_span(
                "writer",
                {"evidences": 0},
                {"abstained": True},
                int((time.perf_counter() - t0) * 1000),
                0,
                None,
                deps.llm.model,
            )
            return {
                "report_markdown": abstain_md,
                "citation_map": {},
                "references_bibtex": "",
                "invalid_citations": [],
            }

        ev_text = "\n\n".join(
            f"[{ev['evidence_id']}] 《{ev.get('paper_title', '')}》"
            f"({ev.get('paper_year') or 'n.d.'}) [source={ev.get('source_kind')}, "
            f"page={ev.get('page_no') or '-'}, section={ev.get('section') or '-'}]\n"
            f"{ev.get('context', ev.get('quote', ''))[:700]}"
            for ev in evidences[:14]
        )
        gaps = state.get("missing_gaps", [])
        gaps_note = (
            "\n\n注意：以下研究缺口在当前检索预算内证据仍不充分，请在“局限性与研究空白”中如实说明：\n"
            + "\n".join(f"- {g}" for g in gaps[:5])
            if gaps
            else ""
        )
        allowed_eids = ", ".join(f"[{ev['evidence_id']}]" for ev in evidences[:14])
        user_prompt = (
            f"研究主题：{state['query']}\n"
            f"研究子问题：{state.get('sub_questions', [])}\n"
            f"候选论断及编号：{state.get('candidate_claims', [])}\n"
            f"严格允许引用的证据编号（严禁引用此列表之外的任何编号）：{allowed_eids}\n\n"
            f"可用证据列表：\n{ev_text}{gaps_note}"
        )

        tokens = 0
        error: str | None = None
        try:
            resp = await deps.llm.chat_text(
                WRITER_SYSTEM, user_prompt, temperature=0.3, max_tokens=2800
            )
            tokens = resp.total_tokens
            draft = resp.content.strip()
            lines = draft.splitlines()
            narrative = [line for line in lines if not line.lstrip().startswith((">", "#", "```"))]
            localized, used = await _localize_narrative(narrative, deps.llm)
            draft = "\n".join(localized.get(line, line) for line in lines)
            tokens += used
        except Exception as exc:
            error = f"{type(exc).__name__}: {exc}"
            bullets = "\n".join(
                f"- [{ev['evidence_id']}] **{ev.get('paper_title', '')}**："
                f"{ev.get('quote', '')[:200]}"
                for ev in evidences[:8]
            )
            draft = (
                f"## 1. 研究背景与问题界定\n针对“{state['query']}”，模型写作阶段发生异常"
                f"（{error}），以下展示检索到的原始证据片段：\n\n{bullets}"
            )

        citation_map, invalid_citations, ref_section, bibtex = _build_references_and_bibtex(
            draft, evidences, papers
        )
        full_report = draft + ref_section

        await deps.emit_event(
            "artifact.ready",
            "writer",
            {
                "abstained": False,
                "cited_count": len(citation_map),
                "invalid_citations": invalid_citations,
                "matrix_rows": len(state.get("matrix_rows", [])),
            },
        )
        await deps.record_span(
            "writer",
            {"evidences": len(evidences)},
            {"cited_count": len(citation_map), "invalid_citations": invalid_citations},
            int((time.perf_counter() - t0) * 1000),
            tokens,
            error,
            deps.llm.model,
        )
        return {
            "report_markdown": full_report,
            "citation_map": citation_map,
            "references_bibtex": bibtex,
            "invalid_citations": invalid_citations,
            "total_tokens": state.get("total_tokens", 0) + tokens,
        }

    async def verifier_node(state: ResearchState) -> dict[str, Any]:
        t0 = time.perf_counter()
        evidences = state.get("evidences", [])
        if state.get("cancelled") or state.get("decision") == "abstain" or not evidences:
            return {"verified_claims": [], "verification_summary": {}}

        crossref_fn = deps.crossref_lookup or lookup_crossref
        v_llm = deps.verifier_llm or deps.llm
        res = await run_two_layer_verification(
            report_markdown=state.get("report_markdown", ""),
            evidences=evidences,
            papers=state.get("papers", []),
            candidate_claims=state.get("candidate_claims", []),
            invalid_citations=state.get("invalid_citations", []),
            llm=v_llm,
            crossref_fn=crossref_fn,
        )
        summary = res["verification_summary"]
        tokens = int(res["verifier_tokens"])

        await deps.emit_event(
            "claim.checked",
            "verifier",
            {
                "citation_validity_rate": summary["citation_validity_rate"],
                "claim_support_rate": summary["claim_support_rate"],
                "supported_count": summary["supported_count"],
                "partial_count": summary["partial_count"],
                "refuted_count": summary["refuted_count"],
                "insufficient_count": summary["insufficient_count"],
                "total_claims": summary["total_claims"],
            },
        )
        await deps.record_span(
            "verifier",
            {
                "claims_in": len(state.get("candidate_claims", [])),
                "papers": len(state.get("papers", [])),
            },
            summary,
            int((time.perf_counter() - t0) * 1000),
            tokens,
            None,
            v_llm.model,
        )
        report = res["report_markdown"]
        # Build the opening summary from final verdicts, after claim verification.
        facts = [c for c in res["verified_claims"] if c["verdict"] == "supported"]

        def cited(claim):
            return claim["text"] + " " + "".join(f"[{eid}]" for eid in claim["evidence_ids"])

        gaps = list(state.get("missing_gaps", []))
        gaps.extend(
            cited(c)
            for c in res["verified_claims"]
            if c["verdict"] in {"partial", "insufficient", "refuted"} and c.get("revised_from")
        )
        if summary["unverified_count"]:
            gaps.append("部分论断未完成语义核验，请检查引用原文。")
        readings = []
        seen = set()
        for ev in sorted(evidences, key=lambda e: e["source_kind"] != "full_text"):
            if ev["paper_id"] in seen:
                continue
            seen.add(ev["paper_id"])
            purpose = (
                "核对原文实验条件与指标"
                if ev["source_kind"] == "full_text"
                else "目前仅有摘要，优先查找全文核对实验条件"
            )
            readings.append(f"《{ev.get('paper_title', '')}》：{purpose} [{ev['evidence_id']}]")
            if len(readings) == 3:
                break
        opening = []
        for heading, items in [
            ("已确认事实", [cited(c) for c in facts[:5]] or ["当前尚无通过核验的事实。"]),
            ("关键缺口", gaps[:5] or ["此次核验未标记具体缺口。"]),
            ("建议优先精读篇目", readings),
        ]:
            opening.extend(["### " + heading, *["- " + item for item in items], ""])
        first_section = re.search(r"^##\s*1[.、．\s]", report, re.MULTILINE)
        if first_section:
            report = report[first_section.start() :]
        report = "\n".join(opening) + "\n" + report
        body = report.partition("\n\n## 参考资料（基于真实元数据生成）")[0]
        citation_map, invalid, refs, bibtex = _build_references_and_bibtex(
            body, res["evidences"], state.get("papers", [])
        )
        return {
            "report_markdown": body + refs,
            "citation_map": citation_map,
            "invalid_citations": list(
                dict.fromkeys([*state.get("invalid_citations", []), *invalid])
            ),
            "references_bibtex": bibtex,
            "evidences": res["evidences"],
            "verified_claims": res["verified_claims"],
            "verification_summary": summary,
            "total_tokens": state.get("total_tokens", 0) + tokens,
        }

    def route_after_judge(state: ResearchState) -> str:
        if state.get("cancelled"):
            return "writer"
        decision = state.get("decision", "write")
        if decision == "reflect":
            return "reflect"
        return "writer"

    def route_after_reflect(state: ResearchState) -> str:
        if state.get("cancelled"):
            return "writer"
        if state.get("decision") == "retrieve" and state.get("pending_queries"):
            return "retriever"
        return "writer"

    graph = StateGraph(ResearchState)
    graph.add_node("router", router_node)
    graph.add_node("planner", planner_node)
    graph.add_node("retriever", retriever_node)
    graph.add_node("analyst", analyst_node)
    graph.add_node("judge", judge_node)
    graph.add_node("reflect", reflect_node)
    graph.add_node("writer", writer_node)
    graph.add_node("verifier", verifier_node)

    graph.add_edge(START, "router")
    graph.add_edge("router", "planner")
    graph.add_edge("planner", "retriever")
    graph.add_edge("retriever", "analyst")
    graph.add_edge("analyst", "judge")
    graph.add_conditional_edges(
        "judge",
        route_after_judge,
        {"reflect": "reflect", "writer": "writer"},
    )
    graph.add_conditional_edges(
        "reflect",
        route_after_reflect,
        {"retriever": "retriever", "writer": "writer"},
    )
    graph.add_edge("writer", "verifier")
    graph.add_edge("verifier", END)
    return graph.compile()
