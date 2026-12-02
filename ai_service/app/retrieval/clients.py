import hashlib
from typing import Protocol

import httpx
import numpy as np

from app.config import get_settings


class Embedder(Protocol):
    dim: int

    async def embed(self, texts: list[str]) -> list[np.ndarray]: ...


class Reranker(Protocol):
    async def rerank(
        self, query: str, documents: list[str], top_n: int | None = None
    ) -> list[float] | None: ...


def _l2_normalize(vec: np.ndarray) -> np.ndarray:
    norm = float(np.linalg.norm(vec))
    if norm <= 1e-12:
        return vec.astype(np.float32)
    return (vec / norm).astype(np.float32)


class HttpEmbedder:
    def __init__(
        self,
        base_url: str | None = None,
        api_key: str | None = None,
        model: str | None = None,
        dim: int | None = None,
        batch_size: int = 16,
        timeout: float = 30.0,
    ):
        settings = get_settings()
        self.base_url = (base_url or settings.embedding_api_base_url).rstrip("/")
        self.api_key = api_key or settings.embedding_api_key
        self.model = model or settings.embedding_model
        self.dim = dim or settings.embedding_dim
        self.batch_size = batch_size
        self.timeout = timeout

    async def embed(self, texts: list[str]) -> list[np.ndarray]:
        if not texts:
            return []
        headers = {"Content-Type": "application/json"}
        if self.api_key:
            headers["Authorization"] = f"Bearer {self.api_key}"

        out: list[np.ndarray] = []
        async with httpx.AsyncClient(timeout=self.timeout) as client:
            for start in range(0, len(texts), self.batch_size):
                batch = [t if t.strip() else " " for t in texts[start : start + self.batch_size]]
                resp = await client.post(
                    f"{self.base_url}/embeddings",
                    headers=headers,
                    json={"model": self.model, "input": batch},
                )
                resp.raise_for_status()
                data = sorted(resp.json()["data"], key=lambda item: item["index"])
                if len(data) != len(batch):
                    raise ValueError(
                        f"Embedding count mismatch: expected {len(batch)}, got {len(data)}"
                    )
                for item in data:
                    arr = np.asarray(item["embedding"], dtype=np.float32)
                    if arr.shape[0] != self.dim:
                        raise ValueError(
                            f"Embedding dim mismatch: expected {self.dim}, got {arr.shape[0]}"
                        )
                    out.append(_l2_normalize(arr))
        return out


class FakeEmbedder:
    def __init__(self, dim: int = 64):
        self.dim = dim

    async def embed(self, texts: list[str]) -> list[np.ndarray]:
        vectors: list[np.ndarray] = []
        for text in texts:
            vec = np.zeros(self.dim, dtype=np.float32)
            # Hash character n-grams & words so overlapping terms produce high cosine similarity
            tokens = [t for t in text.lower().split() if t]
            if not tokens:
                tokens = ["_empty_"]
            units = list(tokens)
            for tok in tokens:
                for i in range(max(1, len(tok) - 2)):
                    units.append(tok[i : i + 3])
            for unit in units:
                digest = hashlib.sha256(unit.encode("utf-8")).digest()
                idx = int.from_bytes(digest[:4], "little") % self.dim
                sign = 1.0 if (digest[4] & 1) == 0 else -1.0
                vec[idx] += sign
            vectors.append(_l2_normalize(vec))
        return vectors


class HttpReranker:
    def __init__(
        self,
        url: str | None = None,
        model: str | None = None,
        timeout: float = 15.0,
    ):
        settings = get_settings()
        self.url = url or settings.reranker_api_url
        self.model = model or settings.reranker_model
        self.timeout = timeout

    async def rerank(
        self, query: str, documents: list[str], top_n: int | None = None
    ) -> list[float] | None:
        if not documents:
            return []
        try:
            async with httpx.AsyncClient(timeout=self.timeout) as client:
                resp = await client.post(
                    self.url,
                    json={
                        "model": self.model,
                        "query": query,
                        "documents": [d[:1500] for d in documents],
                        "top_n": top_n or len(documents),
                    },
                )
                resp.raise_for_status()
                results = resp.json().get("results") or []
                scores = [0.0] * len(documents)
                for item in results:
                    idx = int(item["index"])
                    if 0 <= idx < len(documents):
                        scores[idx] = float(item["relevance_score"])
                return scores
        except Exception:
            return None


class NoopReranker:
    async def rerank(
        self, query: str, documents: list[str], top_n: int | None = None
    ) -> list[float] | None:
        return None
