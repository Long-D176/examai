#!/usr/bin/env bash
set -Eeuo pipefail
cd "$(dirname "$(readlink -f "$0")")/.."
mkdir -p output/security-scan-r2
out=$(realpath output/security-scan-r2)
# Git Bash không được đổi /zap/wrk thành đường dẫn Windows trong container.
export MSYS_NO_PATHCONV=1
project=examai-staging
namespace="$project-caddy-1"
[[ $(docker inspect -f '{{index .Config.Labels "com.docker.compose.project"}}' "$namespace") = "$project" ]] || exit 1
sidecar="$project-zap-socat"
cleanup() { docker rm -f "$sidecar" >/dev/null 2>&1 || true; }
trap cleanup EXIT
# Cùng network namespace Caddy; không cần Docker Desktop host networking.
docker run -d --rm --name "$sidecar" --network "container:$namespace" alpine:3.22.2 sh -c 'apk add --no-cache socat >/dev/null && exec socat TCP-LISTEN:8443,fork,bind=127.0.0.1 TCP:127.0.0.1:443' >/dev/null
ready=0
for _ in {1..30}; do
  if docker exec "$sidecar" sh -c "netstat -ltn | grep -q ':8443 '"; then ready=1; break; fi
  sleep 1
done
[[ "$ready" = 1 ]] || { echo 'Sidecar chưa sẵn sàng' >&2; exit 1; }
node deploy/prepare-zap-openapi.mjs
failed=0
scan() {
  local code=0
  "$@" || code=$?
  # ZAP exit 2 = WARN cần phân loại, không phải FAIL. Lỗi công cụ/FAIL vẫn làm cổng đỏ.
  if [[ "$code" != 0 && "$code" != 2 ]]; then failed=1; fi
}
scan docker run --rm --network "container:$namespace" -v "$out:/zap/wrk:rw" zaproxy/zap-stable:2.16.1 zap-baseline.py -t https://localhost:8443 -J baseline.json -r baseline.html
for role in student lecturer admin; do
  scan docker run --rm --network "container:$namespace" -e "ZAP_ROLE=$role" -v "$out:/zap/wrk:rw" -v "$PWD/deploy/zap-auth.py:/zap/hooks/auth.py:ro" zaproxy/zap-stable:2.16.1 zap-full-scan.py -t https://localhost:8443 --hook=/zap/hooks/auth.py -J "full-$role.json" -r "full-$role.html"
  scan docker run --rm --network "container:$namespace" -e "ZAP_ROLE=$role" -v "$out:/zap/wrk:rw" -v "$PWD/deploy/zap-auth.py:/zap/hooks/auth.py:ro" -v "$PWD/deploy/zap-api-auth.py:/zap/hooks/api-auth.py:ro" zaproxy/zap-stable:2.16.1 zap-api-scan.py -t /zap/wrk/openapi-staging.json -f openapi --hook=/zap/hooks/api-auth.py -J "api-$role.json" -r "api-$role.html"
done
docker run --rm --network "container:$namespace" -v "$out:/out" drwetter/testssl.sh:3.2 --jsonfile /out/testssl.json https://localhost:8443 || failed=1
# Chỉ quét TCP loopback; không nhắm mạng trường hay host ngoài.
for port in 80 443 3000 5173 5432 8080 8443; do
  if timeout 1 bash -c "echo >/dev/tcp/127.0.0.1/$port" 2>/dev/null; then printf '%s open\n' "$port"; fi
done > "$out/localhost-ports.txt"
exit "$failed"
