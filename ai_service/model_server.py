"""Local HuggingFace Embedding (Qwen3-Embedding-4B) and Reranker (Qwen3-Reranker-4B) HTTP server.

Runs inside a CUDA-enabled Python environment (configured via CUDA_VENV).
"""

import os
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

import torch
import torch.nn.functional as F
from fastapi import FastAPI
from pydantic import BaseModel, Field
from transformers import AutoModel, AutoModelForCausalLM, AutoTokenizer

EMBED_PATH = Path(
    os.getenv("EMBEDDING_MODEL_PATH", str(Path.home() / "models" / "Qwen3-Embedding-4B"))
)
RERANK_PATH = Path(
    os.getenv("RERANKER_MODEL_PATH", str(Path.home() / "models" / "Qwen3-Reranker-4B"))
)
EMBED_NAME = os.getenv("EMBEDDING_MODEL", "Qwen3-Embedding-4B")
RERANK_NAME = os.getenv("RERANKER_MODEL", "Qwen3-Reranker-4B")
EMBED_DIM = int(os.getenv("EMBEDDING_DIM", "1024"))
REQUESTED_DEVICE = os.getenv("MODEL_DEVICE", "cuda:0")
EMBED_BATCH_SIZE = 16
RERANK_BATCH_SIZE = 8
EMBED_MAX_LENGTH = 2048
RERANK_MAX_LENGTH = 2048

DEFAULT_RERANK_INSTRUCT = (
    "Given an academic research query, retrieve relevant paper passages "
    "that provide direct evidence or answer the query"
)
RERANK_PREFIX = (
    "<|im_start|>system\n"
    "Judge whether the Document meets the requirements based on the Query and the "
    'Instruct provided. Note that the answer can only be "yes" or "no".'
    "<|im_end|>\n<|im_start|>user\n"
)
RERANK_SUFFIX = "<|im_end|>\n<|im_start|>assistant\n<think>\n\n</think>\n\n"

_STATE: dict[str, Any] = {}


def _resolve_device() -> tuple[torch.device, torch.dtype]:
    if REQUESTED_DEVICE.startswith("cuda") and torch.cuda.is_available():
        dtype = torch.bfloat16 if torch.cuda.is_bf16_supported() else torch.float16
        return torch.device(REQUESTED_DEVICE), dtype
    return torch.device("cpu"), torch.float32


def _last_token_pool(
    last_hidden_states: torch.Tensor, attention_mask: torch.Tensor
) -> torch.Tensor:
    left_padding = bool(attention_mask[:, -1].sum() == attention_mask.shape[0])
    if left_padding:
        return last_hidden_states[:, -1]
    sequence_lengths = attention_mask.sum(dim=1) - 1
    batch_size = last_hidden_states.shape[0]
    return last_hidden_states[
        torch.arange(batch_size, device=last_hidden_states.device), sequence_lengths
    ]


@asynccontextmanager
async def lifespan(app: FastAPI):
    device, dtype = _resolve_device()

    embed_tok = AutoTokenizer.from_pretrained(
        str(EMBED_PATH), padding_side="left", local_files_only=True
    )
    if embed_tok.pad_token is None:
        embed_tok.pad_token = embed_tok.eos_token
    embed_model = AutoModel.from_pretrained(
        str(EMBED_PATH), dtype=dtype, local_files_only=True
    ).to(device)
    embed_model.eval()

    rerank_tok = AutoTokenizer.from_pretrained(
        str(RERANK_PATH), padding_side="left", local_files_only=True
    )
    if rerank_tok.pad_token is None:
        rerank_tok.pad_token = rerank_tok.eos_token
    rerank_model = AutoModelForCausalLM.from_pretrained(
        str(RERANK_PATH), dtype=dtype, local_files_only=True
    ).to(device)
    rerank_model.eval()

    prefix_tokens = rerank_tok.encode(RERANK_PREFIX, add_special_tokens=False)
    suffix_tokens = rerank_tok.encode(RERANK_SUFFIX, add_special_tokens=False)
    token_false_id = rerank_tok.convert_tokens_to_ids("no")
    token_true_id = rerank_tok.convert_tokens_to_ids("yes")

    _STATE.update(
        {
            "device": str(device),
            "dtype": str(dtype),
            "embed_tok": embed_tok,
            "embed_model": embed_model,
            "rerank_tok": rerank_tok,
            "rerank_model": rerank_model,
            "prefix_tokens": prefix_tokens,
            "suffix_tokens": suffix_tokens,
            "token_false_id": token_false_id,
            "token_true_id": token_true_id,
        }
    )
    yield
    _STATE.clear()


app = FastAPI(title="ResearchPilot Local Embedding & Rerank Server", lifespan=lifespan)


class EmbeddingRequest(BaseModel):
    model: str = EMBED_NAME
    input: str | list[str]
    dimensions: int | None = None


class RerankRequest(BaseModel):
    model: str = RERANK_NAME
    query: str
    documents: list[str] = Field(default_factory=list)
    top_n: int | None = None
    instruction: str | None = None


@app.get("/health")
def health():
    return {
        "status": "ok",
        "device": _STATE.get("device"),
        "dtype": _STATE.get("dtype"),
        "embedding_model": EMBED_NAME,
        "embedding_dim": EMBED_DIM,
        "reranker_model": RERANK_NAME,
    }


@app.post("/v1/embeddings")
def create_embeddings(req: EmbeddingRequest):
    texts = [req.input] if isinstance(req.input, str) else list(req.input)
    if not texts:
        return {"object": "list", "data": [], "model": req.model}

    tok = _STATE["embed_tok"]
    model = _STATE["embed_model"]
    device = torch.device(_STATE["device"])
    target_dim = req.dimensions or EMBED_DIM

    vectors: list[list[float]] = []
    with torch.inference_mode():
        for start in range(0, len(texts), EMBED_BATCH_SIZE):
            batch = [t if t.strip() else " " for t in texts[start : start + EMBED_BATCH_SIZE]]
            encoded = tok(
                batch,
                padding=True,
                truncation=True,
                max_length=EMBED_MAX_LENGTH,
                return_tensors="pt",
            ).to(device)
            outputs = model(**encoded)
            pooled = _last_token_pool(outputs.last_hidden_state, encoded["attention_mask"])
            if target_dim > 0 and pooled.shape[-1] > target_dim:
                pooled = pooled[:, :target_dim]
            normed = F.normalize(pooled.float(), p=2, dim=-1)
            vectors.extend(normed.cpu().tolist())
            del encoded, outputs, pooled, normed
    if torch.cuda.is_available():
        torch.cuda.empty_cache()

    data = [
        {"object": "embedding", "index": idx, "embedding": vec}
        for idx, vec in enumerate(vectors)
    ]
    return {"object": "list", "data": data, "model": req.model}


@app.post("/v1/rerank")
def rerank_documents(req: RerankRequest):
    if not req.documents:
        return {"results": [], "model": req.model}

    tok = _STATE["rerank_tok"]
    model = _STATE["rerank_model"]
    device = torch.device(_STATE["device"])
    prefix_tokens: list[int] = _STATE["prefix_tokens"]
    suffix_tokens: list[int] = _STATE["suffix_tokens"]
    token_false_id: int = _STATE["token_false_id"]
    token_true_id: int = _STATE["token_true_id"]
    instruct = req.instruction or DEFAULT_RERANK_INSTRUCT

    pairs = [
        f"<Instruct>: {instruct}\n<Query>: {req.query}\n<Document>: {doc}"
        for doc in req.documents
    ]
    max_body = RERANK_MAX_LENGTH - len(prefix_tokens) - len(suffix_tokens)

    scores: list[float] = []
    with torch.inference_mode():
        for start in range(0, len(pairs), RERANK_BATCH_SIZE):
            batch_pairs = pairs[start : start + RERANK_BATCH_SIZE]
            tokenized = tok(
                batch_pairs,
                padding=False,
                truncation="longest_first",
                return_attention_mask=False,
                max_length=max_body,
            )
            tokenized["input_ids"] = [
                prefix_tokens + ids + suffix_tokens for ids in tokenized["input_ids"]
            ]
            padded = tok.pad(
                tokenized,
                padding=True,
                return_tensors="pt",
                max_length=RERANK_MAX_LENGTH,
            ).to(device)
            logits = model(**padded).logits[:, -1, :]
            pair_logits = torch.stack(
                [logits[:, token_false_id], logits[:, token_true_id]], dim=1
            ).float()
            probs = F.log_softmax(pair_logits, dim=1)[:, 1].exp()
            scores.extend(float(s) for s in probs.cpu().tolist())
            del padded, logits, pair_logits, probs
    if torch.cuda.is_available():
        torch.cuda.empty_cache()

    ranked = sorted(
        [{"index": idx, "relevance_score": score} for idx, score in enumerate(scores)],
        key=lambda item: item["relevance_score"],
        reverse=True,
    )
    if req.top_n is not None and req.top_n > 0:
        ranked = ranked[: req.top_n]
    return {"results": ranked, "model": req.model}
