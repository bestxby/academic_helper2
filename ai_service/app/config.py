from functools import lru_cache
from pathlib import Path
from typing import Literal
from urllib.parse import urlsplit

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict

ROOT_DIR = Path(__file__).resolve().parents[2]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=str(ROOT_DIR / ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    retrieval_mode: Literal["hybrid", "sparse"] = "hybrid"
    research_offline: bool = False
    public_demo: bool = False
    max_active_research_jobs: int = Field(default=2, ge=1, le=3)

    ai_service_host: str = "127.0.0.1"
    ai_service_port: int = 8001

    llm_api_base_url: str = "http://127.0.0.1:8008/v1"
    llm_api_key: str = "local-vllm-key"
    llm_model: str = "Qwen3.5-122B-A10B"

    verifier_llm_api_base_url: str | None = None
    verifier_llm_api_key: str | None = None
    verifier_llm_model: str | None = None

    embedding_api_base_url: str = "http://127.0.0.1:8009/v1"
    embedding_api_key: str = "local-embed-key"
    embedding_model: str = "Qwen3-Embedding-4B"
    embedding_dim: int = 1024

    reranker_api_url: str = "http://127.0.0.1:8009/v1/rerank"
    reranker_model: str = "Qwen3-Reranker-4B"
    model_device: str = "cuda:0"

    arxiv_api_url: str = "https://export.arxiv.org/api/query"
    https_proxy: str | None = None

    research_db_path: Path = ROOT_DIR / "data" / "research_v2.db"
    pdf_cache_dir: Path = ROOT_DIR / "data" / "pdf_cache"


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    settings = Settings()
    if settings.research_offline or settings.public_demo:
        endpoints = (settings.llm_api_base_url, settings.verifier_llm_api_base_url,
                     settings.embedding_api_base_url, settings.reranker_api_url)
        if any(urlsplit(url).hostname not in {"127.0.0.1", "::1"} for url in endpoints if url):
            raise ValueError("本地部署模式要求所有模型地址使用本机回环 IP")
    settings.research_db_path.parent.mkdir(parents=True, exist_ok=True)
    settings.pdf_cache_dir.mkdir(parents=True, exist_ok=True)
    return settings
