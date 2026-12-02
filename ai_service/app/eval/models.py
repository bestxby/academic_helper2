from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


TaskCategory = Literal["lookup", "comparison", "metric_check", "conflict", "unanswerable"]
EvalGroup = Literal[
    "B0_plain_llm",
    "B1_v1_baseline",
    "B2_fixed_rag",
    "Ours_full",
    "Ablation_no_reflect",
    "Ablation_no_verifier",
]


class EvalTask(StrictModel):
    task_id: str = Field(..., min_length=1)
    query: str = Field(..., min_length=2)
    category: TaskCategory
    year_from: int | None = None
    year_to: int | None = None
    expected_sub_topics: list[str] = Field(default_factory=list)
    expected_should_answer: bool = True
    gold_keywords: list[str] = Field(default_factory=list)


class TaskMetrics(StrictModel):
    task_id: str
    category: TaskCategory
    completed: bool
    abstained: bool
    abstention_correct: bool
    citation_validity_rate: float = Field(ge=0.0, le=1.0)
    claim_support_rate: float = Field(ge=0.0, le=1.0)
    sub_question_coverage: float = Field(ge=0.0, le=1.0)
    evidences_count: int = Field(ge=0)
    invalid_citations_count: int = Field(ge=0)
    iterations: int = Field(ge=0)
    latency_ms: int = Field(ge=0)
    total_tokens: int = Field(ge=0)
    stop_reason: str = ""
    degraded: bool = False
    error: str | None = None


class RunManifest(StrictModel):
    run_id: str
    group: EvalGroup
    eval_set_path: str
    eval_set_sha256: str = Field(..., min_length=64, max_length=64)
    verifier_model: str | None = None
    concurrency: int | None = None
    llm_model: str
    embedding_model: str
    reranker_model: str
    created_at: str
    task_count: int = Field(ge=1)


class EvalSummary(StrictModel):
    total_tasks: int
    failure_count: int
    task_completion_rate: float
    abstention_accuracy: float
    mean_citation_validity: float
    mean_claim_support: float
    mean_sub_question_coverage: float
    mean_invalid_citations: float
    mean_iterations: float
    latency_p50_ms: float
    latency_p95_ms: float
    mean_tokens: float
