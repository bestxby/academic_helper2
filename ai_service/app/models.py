from typing import Annotated, Any, Literal

from pydantic import BaseModel, Field, StringConstraints


class ProjectCreate(BaseModel):
    title: str = Field(..., min_length=1, max_length=200)
    topic: str = Field(default="", max_length=1000)


class ProjectOut(BaseModel):
    project_id: str
    owner_id: str
    title: str
    topic: str
    created_at: str
    updated_at: str


class JobBudget(BaseModel):
    max_iterations: int = Field(default=2, ge=0, le=5)
    max_pdfs: int = Field(default=5, ge=0, le=15)
    timeout_seconds: int = Field(default=300, ge=30, le=900)


class ResearchScope(BaseModel):
    sub_questions: list[
        Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=500)]
    ] = Field(default_factory=list, max_length=5)
    project_only: bool = False
    paper_ids: list[str] = Field(default_factory=list, max_length=30)


class JobCreate(BaseModel):
    scope: ResearchScope = Field(default_factory=ResearchScope)
    project_id: str | None = None
    query: str = Field(..., min_length=2, max_length=2000)
    mode: Literal["fast", "deep"] = "deep"
    year_from: int | None = Field(default=None, ge=1950, le=2030)
    year_to: int | None = Field(default=None, ge=1950, le=2030)
    budget: JobBudget = Field(default_factory=JobBudget)
    auto_start: bool = True


class JobOut(BaseModel):
    job_id: str
    project_id: str
    owner_id: str
    query: str
    mode: str
    year_from: int | None = None
    year_to: int | None = None
    budget: dict[str, Any]
    status: str
    current_stage: str
    stop_reason: str | None = None
    error_message: str | None = None
    cancel_requested: bool = False
    created_at: str
    updated_at: str
    finished_at: str | None = None
