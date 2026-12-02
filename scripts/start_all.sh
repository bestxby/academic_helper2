#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
LOG_DIR="$ROOT_DIR/logs"
mkdir -p "$LOG_DIR"

echo "[1/4] Ensuring local models (8009 Qwen3-Embedding/Reranker-4B, 8008 Qwen3.5-122B-A10B, 8010 Qwen3-30B-A3B)..."
"$ROOT_DIR/scripts/start_local_models.sh"

if ! ss -ltn | grep -q ':8001 '; then
  echo "[2/4] Starting ResearchPilot Python ai_service on 127.0.0.1:8001..."
  nohup "$ROOT_DIR/ai_service/.venv/bin/uvicorn" app.main:app \
    --app-dir "$ROOT_DIR/ai_service" \
    --host 127.0.0.1 --port 8001 \
    > "$LOG_DIR/ai_service_8001.log" 2>&1 &
else
  echo "[2/4] Port 8001 already listening; skipping ai_service startup."
fi

if [ ! -d "$ROOT_DIR/client/dist" ]; then
  echo "[3/4] Building React frontend..."
  (cd "$ROOT_DIR/client" && npm run build)
else
  echo "[3/4] React frontend dist/ ready."
fi

PORT_VAL="${PORT:-3001}"
if ! ss -ltn | grep -q ":${PORT_VAL} "; then
  echo "[4/4] Starting Express Gateway + Frontend on 0.0.0.0:${PORT_VAL}..."
  nohup env PORT="$PORT_VAL" node "$ROOT_DIR/server/index.js" \
    > "$LOG_DIR/gateway_${PORT_VAL}.log" 2>&1 &
else
  echo "[4/4] Port ${PORT_VAL} already listening; skipping Express startup."
fi

echo "Done! Visit http://localhost:${PORT_VAL} (logs in $LOG_DIR)"
