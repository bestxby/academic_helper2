from pydantic import BaseModel, Field


class AcademicPaper(BaseModel):
    title: str
    authors: list[str] = Field(default_factory=list)
    year: int | None = None
    venue: str = ""
    doi: str | None = None
    arxiv_id: str | None = None
    abstract: str = ""
    source_url: str = ""
    pdf_url: str | None = None
    source_kind: str = "online"
    citation_count: int | None = None
