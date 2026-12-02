#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
case "${1:-}" in
  laptop) export RETRIEVAL_MODE=sparse RESEARCH_OFFLINE=0 ;;
  private)
    export RETRIEVAL_MODE=hybrid RESEARCH_OFFLINE=1
    unset http_proxy HTTP_PROXY https_proxy HTTPS_PROXY ALL_PROXY all_proxy
    export NO_PROXY='*' no_proxy='*' HF_HUB_OFFLINE=1
    ;;
  *) echo '用法：scripts/start_profile.sh laptop|private' >&2; exit 2 ;;
esac
gateway_port="${PORT:-3001}"
backend_port="${AI_SERVICE_PORT:-8001}"
export AI_SERVICE_URL="http://127.0.0.1:$backend_port" PORT="$gateway_port" HOST=127.0.0.1
[[ -x ai_service/.venv/bin/uvicorn && -f client/dist/index.html ]] || { echo '请先按 README 安装依赖并构建前端。'; exit 1; }
ai_service/.venv/bin/python - "$gateway_port" "$backend_port" <<'PY'
import socket, sys
for port in sys.argv[1:]:
    with socket.socket() as s:
        s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        s.bind(("127.0.0.1", int(port)))
PY
ai_service/.venv/bin/uvicorn app.main:app --app-dir ai_service --host 127.0.0.1 --port "$backend_port" &
ai_pid=$!
node server/index.js &
web_pid=$!
trap 'kill "$ai_pid" "$web_pid" 2>/dev/null || true; wait || true' EXIT
trap 'exit 130' INT TERM
echo "打开 http://127.0.0.1:$PORT ；按 Ctrl+C 结束两个服务。"
wait -n "$ai_pid" "$web_pid"
