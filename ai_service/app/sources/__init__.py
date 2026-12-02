from app.sources.academic import (
    deduplicate_papers,
    download_pdf,
    lookup_crossref,
    normalize_arxiv_id,
    normalize_doi,
    search_academic_sources,
    search_arxiv,
    search_openalex,
)
from app.sources.models import AcademicPaper

__all__ = [
    "AcademicPaper",
    "deduplicate_papers",
    "download_pdf",
    "lookup_crossref",
    "normalize_arxiv_id",
    "normalize_doi",
    "search_academic_sources",
    "search_arxiv",
    "search_openalex",
]
