import asyncio
import hashlib
import ipaddress
import re
import socket
import xml.etree.ElementTree as ET
from pathlib import Path
from urllib.parse import urlparse

import httpx

from app.config import get_settings
from app.sources.models import AcademicPaper

ATOM_NS = {"atom": "http://www.w3.org/2005/Atom", "arxiv": "http://arxiv.org/schemas/atom"}
MAX_PDF_BYTES = 30 * 1024 * 1024


def normalize_arxiv_id(raw: str | None) -> str | None:
    if not raw:
        return None
    val = raw.strip()
    val = re.sub(r"^https?://arxiv\.org/(abs|pdf)/", "", val, flags=re.IGNORECASE)
    val = re.sub(r"\.pdf$", "", val, flags=re.IGNORECASE)
    val = re.sub(r"v\d+$", "", val)
    val = val.strip("/")
    return val or None


def normalize_doi(raw: str | None) -> str | None:
    if not raw:
        return None
    val = raw.strip()
    val = re.sub(r"^https?://(dx\.)?doi\.org/", "", val, flags=re.IGNORECASE)
    val = val.strip().lower()
    return val or None


def _norm_title_key(title: str) -> str:
    return re.sub(r"[^a-z0-9\u4e00-\u9fff]+", "", title.lower())


def _is_blocked_ip(ip_str: str) -> bool:
    try:
        ip = ipaddress.ip_address(ip_str)
    except ValueError:
        return True
    return (
        ip.is_private
        or ip.is_loopback
        or ip.is_link_local
        or ip.is_multicast
        or ip.is_reserved
        or ip.is_unspecified
    )


def _validate_public_http_url(url: str) -> str:
    parsed = urlparse(url.strip())
    if parsed.scheme not in {"http", "https"}:
        raise ValueError(f"Unsupported URL scheme: {parsed.scheme}")
    host = (parsed.hostname or "").strip().lower()
    if not host or host in {"localhost", "::1"} or host.endswith((".local", ".internal")):
        raise ValueError(f"Blocked internal hostname: {host}")

    # Direct IP literal check (only when host itself is an IP literal, not a domain name)
    try:
        ipaddress.ip_address(host)
        is_ip_literal = True
    except ValueError:
        is_ip_literal = False

    if is_ip_literal and _is_blocked_ip(host):
        raise ValueError(f"Blocked non-public IP: {host}")

    # Resolve hostname if DNS is available; block if resolves to private/loopback
    try:
        infos = socket.getaddrinfo(host, None)
        for info in infos:
            addr = info[4][0]
            if _is_blocked_ip(addr):
                raise ValueError(f"Blocked resolved internal IP {addr} for {host}")
    except socket.gaierror:
        # Let httpx handle resolution errors or mocked transports in tests
        pass
    return parsed.geturl()


def _reconstruct_openalex_abstract(inv_index: dict[str, list[int]] | None) -> str:
    if not inv_index:
        return ""
    max_pos = -1
    for positions in inv_index.values():
        if positions:
            max_pos = max(max_pos, max(positions))
    if max_pos < 0:
        return ""
    words = [""] * (max_pos + 1)
    for token, positions in inv_index.items():
        for pos in positions:
            if 0 <= pos <= max_pos:
                words[pos] = token
    return " ".join(w for w in words if w).strip()


async def search_arxiv(
    query: str,
    max_results: int = 10,
    year_from: int | None = None,
    year_to: int | None = None,
    client: httpx.AsyncClient | None = None,
) -> list[AcademicPaper]:
    settings = get_settings()
    fetch_count = max(max_results * 2, max_results) if (year_from or year_to) else max_results
    params = {
        "search_query": f"all:{query}",
        "start": 0,
        "max_results": min(fetch_count, 50),
        "sortBy": "relevance",
        "sortOrder": "descending",
    }

    owns_client = client is None
    if client is None:
        client = httpx.AsyncClient(timeout=20.0, proxy=settings.https_proxy)
    try:
        resp = await client.get(settings.arxiv_api_url, params=params)
        resp.raise_for_status()
        root = ET.fromstring(resp.text)
    finally:
        if owns_client:
            await client.aclose()

    papers: list[AcademicPaper] = []
    for entry in root.findall("atom:entry", ATOM_NS):
        raw_id = entry.findtext("atom:id", default="", namespaces=ATOM_NS)
        arxiv_id = normalize_arxiv_id(raw_id)
        title = " ".join((entry.findtext("atom:title", default="", namespaces=ATOM_NS)).split())
        abstract = " ".join(
            (entry.findtext("atom:summary", default="", namespaces=ATOM_NS)).split()
        )
        if not title:
            continue

        published = entry.findtext("atom:published", default="", namespaces=ATOM_NS)
        year: int | None = None
        if len(published) >= 4 and published[:4].isdigit():
            year = int(published[:4])
        if year_from and year and year < year_from:
            continue
        if year_to and year and year > year_to:
            continue

        authors = [
            a.findtext("atom:name", default="", namespaces=ATOM_NS).strip()
            for a in entry.findall("atom:author", ATOM_NS)
        ]
        authors = [a for a in authors if a]

        doi_raw = entry.findtext("arxiv:doi", default="", namespaces=ATOM_NS)
        doi = normalize_doi(doi_raw)
        venue = (
            entry.findtext("arxiv:journal_ref", default="", namespaces=ATOM_NS).strip() or "arXiv"
        )

        pdf_url: str | None = None
        for link in entry.findall("atom:link", ATOM_NS):
            if link.attrib.get("title") == "pdf" or link.attrib.get("type") == "application/pdf":
                pdf_url = link.attrib.get("href")
                break
        if not pdf_url and arxiv_id:
            pdf_url = f"https://arxiv.org/pdf/{arxiv_id}.pdf"

        papers.append(
            AcademicPaper(
                title=title,
                authors=authors,
                year=year,
                venue=venue,
                doi=doi,
                arxiv_id=arxiv_id,
                abstract=abstract,
                source_url=f"https://arxiv.org/abs/{arxiv_id}" if arxiv_id else raw_id,
                pdf_url=pdf_url,
                source_kind="arxiv",
            )
        )
        if len(papers) >= max_results:
            break
    return papers


async def search_openalex(
    query: str,
    max_results: int = 10,
    year_from: int | None = None,
    year_to: int | None = None,
    client: httpx.AsyncClient | None = None,
) -> list[AcademicPaper]:
    settings = get_settings()
    params: dict[str, str | int] = {
        "search": query,
        "per-page": min(max_results, 25),
        "mailto": "researchpilot@sysu.edu.cn",
    }
    filters = []
    if year_from and year_to:
        filters.append(f"publication_year:{year_from}-{year_to}")
    elif year_from:
        filters.append(f"from_publication_date:{year_from}-01-01")
    elif year_to:
        filters.append(f"to_publication_date:{year_to}-12-31")
    if filters:
        params["filter"] = ",".join(filters)

    owns_client = client is None
    if client is None:
        client = httpx.AsyncClient(timeout=20.0, proxy=settings.https_proxy)
    try:
        resp = await client.get(
            "https://api.openalex.org/works",
            params=params,
            headers={"User-Agent": "ResearchPilot/2.0 (mailto:researchpilot@example.edu)"},
        )
        resp.raise_for_status()
        payload = resp.json()
    finally:
        if owns_client:
            await client.aclose()

    papers: list[AcademicPaper] = []
    for work in payload.get("results", []):
        title = " ".join((work.get("display_name") or work.get("title") or "").split())
        if not title:
            continue
        doi = normalize_doi(work.get("doi"))
        year = work.get("publication_year")

        authors = []
        for authorship in work.get("authorships", []):
            name = (authorship.get("author") or {}).get("display_name")
            if name:
                authors.append(name.strip())

        primary_loc = work.get("primary_location") or {}
        source_obj = primary_loc.get("source") or {}
        venue = source_obj.get("display_name") or ""
        source_url = (
            primary_loc.get("landing_page_url")
            or (f"https://doi.org/{doi}" if doi else work.get("id") or "")
        )
        open_access = work.get("open_access") or {}
        pdf_url = primary_loc.get("pdf_url") or open_access.get("oa_url")

        ids = work.get("ids") or {}
        arxiv_id = None
        for candidate in (ids.get("arxiv"), source_url, pdf_url):
            if candidate and "arxiv.org/" in str(candidate):
                arxiv_id = normalize_arxiv_id(str(candidate))
                if arxiv_id:
                    break

        abstract = _reconstruct_openalex_abstract(work.get("abstract_inverted_index"))
        papers.append(
            AcademicPaper(
                title=title,
                authors=authors,
                year=year,
                venue=venue,
                doi=doi,
                arxiv_id=arxiv_id,
                abstract=abstract,
                source_url=source_url,
                pdf_url=pdf_url,
                source_kind="openalex",
                citation_count=work.get("cited_by_count"),
            )
        )
    return papers


async def lookup_crossref(
    doi: str | None = None,
    title: str | None = None,
    client: httpx.AsyncClient | None = None,
) -> AcademicPaper | None:
    settings = get_settings()
    if settings.research_offline:
        return None
    norm_doi = normalize_doi(doi)
    if not norm_doi and not (title and title.strip()):
        return None

    owns_client = client is None
    if client is None:
        client = httpx.AsyncClient(timeout=15.0, proxy=settings.https_proxy)
    try:
        headers = {"User-Agent": "ResearchPilot/2.0 (mailto:researchpilot@example.edu)"}
        if norm_doi:
            resp = await client.get(
                f"https://api.crossref.org/works/{norm_doi}",
                headers=headers,
            )
            if resp.status_code == 404:
                return None
            resp.raise_for_status()
            item = resp.json().get("message") or {}
        else:
            resp = await client.get(
                "https://api.crossref.org/works",
                params={"query.title": title.strip(), "rows": 1},
                headers=headers,
            )
            resp.raise_for_status()
            items = (resp.json().get("message") or {}).get("items") or []
            if not items:
                return None
            item = items[0]
    finally:
        if owns_client:
            await client.aclose()

    titles = item.get("title") or []
    res_title = " ".join(titles[0].split()) if titles else ""
    if not res_title:
        return None

    authors = []
    for a in item.get("author", []):
        given = a.get("given", "").strip()
        family = a.get("family", "").strip()
        full = f"{given} {family}".strip()
        if full:
            authors.append(full)

    year = None
    for date_key in ("published-print", "published-online", "created"):
        parts = ((item.get(date_key) or {}).get("date-parts") or [[]])[0]
        if parts and isinstance(parts[0], int):
            year = parts[0]
            break

    container = item.get("container-title") or []
    venue = container[0].strip() if container else ""
    res_doi = normalize_doi(item.get("DOI"))
    return AcademicPaper(
        title=res_title,
        authors=authors,
        year=year,
        venue=venue,
        doi=res_doi,
        source_url=item.get("URL") or (f"https://doi.org/{res_doi}" if res_doi else ""),
        source_kind="crossref",
        citation_count=item.get("is-referenced-by-count"),
    )


def _merge_paper(existing: AcademicPaper, incoming: AcademicPaper) -> AcademicPaper:
    return AcademicPaper(
        title=existing.title if len(existing.title) >= len(incoming.title) else incoming.title,
        authors=existing.authors or incoming.authors,
        year=existing.year or incoming.year,
        venue=existing.venue if (existing.venue and existing.venue != "arXiv") else (
            incoming.venue or existing.venue
        ),
        doi=existing.doi or incoming.doi,
        arxiv_id=existing.arxiv_id or incoming.arxiv_id,
        abstract=existing.abstract if len(existing.abstract) >= len(incoming.abstract) else (
            incoming.abstract
        ),
        source_url=existing.source_url or incoming.source_url,
        pdf_url=existing.pdf_url or incoming.pdf_url,
        source_kind=existing.source_kind,
        citation_count=existing.citation_count if existing.citation_count is not None else (
            incoming.citation_count
        ),
    )


def deduplicate_papers(papers: list[AcademicPaper]) -> list[AcademicPaper]:
    merged: list[AcademicPaper] = []
    by_doi: dict[str, int] = {}
    by_arxiv: dict[str, int] = {}
    by_title: dict[str, int] = {}

    for paper in papers:
        doi = normalize_doi(paper.doi)
        arxiv_id = normalize_arxiv_id(paper.arxiv_id)
        title_key = _norm_title_key(paper.title)

        idx: int | None = None
        if doi and doi in by_doi:
            idx = by_doi[doi]
        elif arxiv_id and arxiv_id in by_arxiv:
            idx = by_arxiv[arxiv_id]
        elif title_key and title_key in by_title:
            idx = by_title[title_key]

        norm_paper = paper.model_copy(update={"doi": doi, "arxiv_id": arxiv_id})
        if idx is None:
            idx = len(merged)
            merged.append(norm_paper)
        else:
            merged[idx] = _merge_paper(merged[idx], norm_paper)

        current = merged[idx]
        if current.doi:
            by_doi[current.doi] = idx
        if current.arxiv_id:
            by_arxiv[current.arxiv_id] = idx
        if title_key:
            by_title[title_key] = idx

    return merged


async def search_academic_sources(
    query: str,
    max_results: int = 10,
    year_from: int | None = None,
    year_to: int | None = None,
) -> tuple[list[AcademicPaper], list[str]]:
    if get_settings().research_offline:
        return [], ["离线模式仅检索项目材料"]
    arxiv_task = search_arxiv(query, max_results=max_results, year_from=year_from, year_to=year_to)
    openalex_task = search_openalex(
        query, max_results=max_results, year_from=year_from, year_to=year_to
    )
    results = await asyncio.gather(arxiv_task, openalex_task, return_exceptions=True)

    collected: list[AcademicPaper] = []
    errors: list[str] = []
    for source_name, res in zip(("arxiv", "openalex"), results, strict=True):
        if isinstance(res, Exception):
            errors.append(f"{source_name}: {type(res).__name__}: {res}")
        else:
            collected.extend(res)

    return deduplicate_papers(collected), errors


async def download_pdf(
    pdf_url: str,
    cache_dir: Path,
    paper_key: str,
    timeout: float = 25.0,
    client: httpx.AsyncClient | None = None,
) -> Path:
    if get_settings().research_offline:
        raise ValueError("离线模式仅使用已上传 PDF")
    safe_url = _validate_public_http_url(pdf_url)
    cache_dir.mkdir(parents=True, exist_ok=True)
    digest = hashlib.sha256(paper_key.encode("utf-8")).hexdigest()[:16]
    target = cache_dir / f"{digest}.pdf"
    if target.exists() and target.stat().st_size > 100:
        return target

    settings = get_settings()
    owns_client = client is None
    if client is None:
        client = httpx.AsyncClient(
            timeout=timeout,
            proxy=settings.https_proxy,
            follow_redirects=True,
        )
    try:
        resp = await client.get(safe_url, headers={"User-Agent": "ResearchPilot/2.0"})
        resp.raise_for_status()
        _validate_public_http_url(str(resp.url))
        content = resp.content
    finally:
        if owns_client:
            await client.aclose()

    if len(content) > MAX_PDF_BYTES:
        raise ValueError(f"PDF exceeds max size ({len(content)} bytes > {MAX_PDF_BYTES})")
    if not content.startswith(b"%PDF-"):
        raise ValueError("Downloaded payload is not a valid PDF (%PDF- header missing)")

    target.write_bytes(content)
    return target
