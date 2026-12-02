#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

# Check the live processes rather than trusting config files that may not have been loaded.
python3 - <<'PY'
import json
import subprocess
import urllib.request

ports = (3001, 8001, 8008, 8009, 8010)
listeners = subprocess.check_output(["ss", "-Hlt"], text=True)
addresses = [line.split()[3] for line in listeners.splitlines()]
http = urllib.request.build_opener(urllib.request.ProxyHandler({}))
for port in ports:
    bound = [addr for addr in addresses if addr.rpartition(":")[2] == str(port)]
    if bound != [f"127.0.0.1:{port}"]:
        raise SystemExit(f"{port} 需要独占监听 127.0.0.1，请先检查服务状态。")
    route = "/api/health" if port == 3001 else "/health"
    with http.open(f"http://127.0.0.1:{port}{route}", timeout=5) as response:
        if port in (3001, 8001):
            status = json.load(response)
            field = "publicDemo" if port == 3001 else "public_demo"
            if status.get("status") != "ok" or status.get(field) is not True:
                raise SystemExit(f"{port} 尚未启用公网体验模式。")
    print(f"{port} 健康，监听 127.0.0.1")
PY

if [[ "${1:-}" == --check ]]; then exit 0; fi
token_file="${1:-$HOME/.config/cloudflared/researchpilot.token}"
if [[ ! -s "$token_file" || ! -r "$token_file" ]]; then
  echo '需要 Cloudflare 命名 Tunnel 的 token 文件。用法：scripts/start_cloudflare_tunnel.sh /path/to/token-file' >&2
  exit 2
fi
exec "${CLOUDFLARED_BIN:-$HOME/.local/bin/cloudflared}" tunnel --no-autoupdate run --token-file "$token_file"

