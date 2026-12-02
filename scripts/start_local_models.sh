#!/usr/bin/env bash
set -euo pipefail
export VLLM_NO_USAGE_STATS=1 DO_NOT_TRACK=1 HF_HUB_DISABLE_TELEMETRY=1

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
CUDA_VENV="${CUDA_VENV:-$HOME/dify_vllm_uv310}"
LOG_DIR="$ROOT_DIR/logs"
mkdir -p "$LOG_DIR"

LLM_MODEL_PATH="${LLM_MODEL_PATH:-$HOME/models/Qwen3.5-122B-A10B-GPTQ-Int4}"
LLM_MODEL_NAME="${LLM_MODEL_NAME:-Qwen3.5-122B-A10B}"
LLM_GPU_MEM_UTIL="${LLM_GPU_MEM_UTIL:-0.62}"
LLM_MAX_MODEL_LEN="${LLM_MAX_MODEL_LEN:-32768}"

VERIFIER_MODEL_PATH="${VERIFIER_MODEL_PATH:-$HOME/models/Qwen3-30B-A3B-Instruct-2507-W4A16}"
VERIFIER_MODEL_NAME="${VERIFIER_MODEL_NAME:-Qwen3-30B-A3B-Instruct-2507}"
VERIFIER_GPU_MEM_UTIL="${VERIFIER_GPU_MEM_UTIL:-0.25}"
VERIFIER_MAX_MODEL_LEN="${VERIFIER_MAX_MODEL_LEN:-24576}"

if ! ss -ltn | grep -q ':8009 '; then
  echo "Starting local Qwen3-Embedding-4B + Qwen3-Reranker-4B server on GPU 0 (port 8009)..."
  nohup env CUDA_VISIBLE_DEVICES=0 MODEL_DEVICE=cuda:0 \
    EMBEDDING_MODEL_PATH="${EMBEDDING_MODEL_PATH:-$HOME/models/Qwen3-Embedding-4B}" \
    RERANKER_MODEL_PATH="${RERANKER_MODEL_PATH:-$HOME/models/Qwen3-Reranker-4B}" \
    EMBEDDING_MODEL=Qwen3-Embedding-4B \
    RERANKER_MODEL=Qwen3-Reranker-4B \
    EMBEDDING_DIM=1024 \
    "$CUDA_VENV/bin/python" -m uvicorn model_server:app \
    --app-dir "$ROOT_DIR/ai_service" \
    --host 127.0.0.1 --port 8009 \
    > "$LOG_DIR/embed_rerank_8009.log" 2>&1 &
else
  echo "Port 8009 already listening; skipping embed/rerank startup."
fi

wait_for_model() {
  local port="$1"
  local attempts="$2"
  local attempt
  for ((attempt = 0; attempt < attempts; attempt++)); do
    if curl --noproxy '*' --max-time 2 -fs "http://127.0.0.1:$port/health" >/dev/null; then
      return 0
    fi
    sleep 2
  done
  echo "Port $port did not become healthy. Check $LOG_DIR." >&2
  return 1
}

wait_for_model 8009 90

if ! ss -ltn | grep -q ':8008 '; then
  echo "Starting local vLLM $LLM_MODEL_NAME server on GPUs 0 and 1 (port 8008)..."
  nohup env CUDA_VISIBLE_DEVICES=0,1 VLLM_MEMORY_PROFILER_ESTIMATE_CUDAGRAPHS=1 \
    "$CUDA_VENV/bin/vllm" serve "$LLM_MODEL_PATH" \
    --served-model-name "$LLM_MODEL_NAME" \
    --language-model-only --tensor-parallel-size 2 --max-num-batched-tokens 4096 \
    --host 127.0.0.1 --port 8008 \
    --max-model-len "$LLM_MAX_MODEL_LEN" \
    --max-num-seqs 16 \
    --gpu-memory-utilization "$LLM_GPU_MEM_UTIL" \
    --enable-prefix-caching \
    --api-key local-vllm-key \
    > "$LOG_DIR/vllm_8008.log" 2>&1 &
else
  echo "Port 8008 already listening; skipping vLLM startup."
fi

wait_for_model 8008 240

if ! ss -ltn | grep -q ':8010 '; then
  echo "Starting local Verifier vLLM $VERIFIER_MODEL_NAME server on GPU 1 (port 8010)..."
  nohup env CUDA_VISIBLE_DEVICES=1 VLLM_MEMORY_PROFILER_ESTIMATE_CUDAGRAPHS=1 \
    "$CUDA_VENV/bin/vllm" serve "$VERIFIER_MODEL_PATH" \
    --served-model-name "$VERIFIER_MODEL_NAME" \
    --host 127.0.0.1 --port 8010 \
    --max-model-len "$VERIFIER_MAX_MODEL_LEN" \
    --max-num-seqs 16 \
    --gpu-memory-utilization "$VERIFIER_GPU_MEM_UTIL" \
    --enable-prefix-caching \
    --api-key local-vllm-key \
    > "$LOG_DIR/vllm_verifier_8010.log" 2>&1 &
else
  echo "Port 8010 already listening; skipping verifier vLLM startup."
fi

wait_for_model 8010 180
