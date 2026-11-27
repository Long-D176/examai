#!/usr/bin/env bash
set -Eeuo pipefail

# Chỉ dùng dữ liệu giả trong database tạm, không đọc .env hay khởi động ứng dụng.
if [[ $# -ne 2 ]]; then
  echo "Cách dùng: $0 <api|worker|web|owner|owner-web> <image-ref>" >&2
  exit 2
fi
service=$1
image=$2
case "$service" in
  api|worker|web|owner|owner-web) ;;
  *) echo "Service không hợp lệ: $service" >&2; exit 2 ;;
esac

prefix="examai-smoke-${service}-$$-${RANDOM}"
network="${prefix}-net"
postgres="${prefix}-db"
probe="${prefix}-probe"
step="kiểm tra kiến trúc image"
network_created=false
cleanup() {
  local status=$?
  trap - EXIT
  if (( status != 0 )); then
    echo "LỖI [$service]: $step (exit $status)" >&2
  fi
  # Xóa cả container đang chạy khi kiểm thử lỗi hoặc runner nhận tín hiệu dừng.
  docker rm -fv "$probe" "$postgres" >/dev/null 2>&1 || true
  if [[ "$network_created" == true ]]; then
    docker network rm "$network" >/dev/null 2>&1 || true
  fi
  exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

[[ $(docker image inspect --format '{{.Os}}/{{.Architecture}}' "$image") == linux/arm64 ]]
echo "ĐẠT [$service]: image linux/arm64"

if [[ "$service" == web || "$service" == owner || "$service" == owner-web ]]; then
  step="nginx -t"
  # nginx.conf proxy tới http://api:3000; tên `api` chỉ có trong mạng compose nên trỏ tạm về loopback để nginx -t phân giải được.
  docker run --rm --name "$probe" --platform linux/arm64 --add-host api:127.0.0.1 "$image" nginx -t
  echo "ĐẠT [$service]: nginx -t"
  exit 0
fi

step="khởi động PostgreSQL tạm"
docker network create "$network" >/dev/null
network_created=true
# Postgres chạy kiến trúc gốc của runner: chỉ image cần kiểm mới chạy qua QEMU (nhanh hơn, ít rủi ro crash QEMU).
docker run -d --name "$postgres" --network "$network" \
  --network-alias db -e POSTGRES_USER=smoke -e POSTGRES_PASSWORD=smoke \
  -e POSTGRES_DB=smoke_test postgres:17-alpine >/dev/null
ready=false
for (( attempt=0; attempt<60; attempt++ )); do
  if docker exec "$postgres" pg_isready -h 127.0.0.1 -U smoke -d smoke_test >/dev/null 2>&1; then
    ready=true
    break
  fi
  sleep 2
done
[[ "$ready" == true ]]
echo "ĐẠT [$service]: PostgreSQL sẵn sàng"
database_url='postgresql://smoke:smoke@db:5432/smoke_test?schema=public'
run_probe() {
  docker run --rm --name "$probe" --platform linux/arm64 --network "$network" \
    -e DATABASE_URL="$database_url" "$image" "$@"
}

if [[ "$service" == api ]]; then
  step="Prisma migrate deploy (schema engine)"
  run_probe node node_modules/prisma/build/index.js migrate deploy
  echo "ĐẠT [$service]: migrate deploy"
  step="argon2 hash/verify"
  run_probe node -e '
    const assert = require("node:assert/strict");
    assert.equal(process.arch, "arm64");
    const argon2 = require("argon2");
    (async () => {
      const hash = await argon2.hash("x");
      assert.equal(await argon2.verify(hash, "x"), true);
    })().catch(error => { console.error(error); process.exitCode = 1; });
  '
  echo "ĐẠT [$service]: argon2 hash/verify"
else
  step="prompt_spec.json"
  run_probe sh -c 'test -f ml/examai_ml/prompt_spec.json'
  echo "ĐẠT [$service]: prompt_spec.json"
fi

# SELECT 1 không cần bảng, nên worker không phụ thuộc image API hay migration.
step="Prisma SELECT 1 (query engine)"
run_probe node -e '
  const assert = require("node:assert/strict");
  assert.equal(process.arch, "arm64");
  const client = new (require("@prisma/client").PrismaClient)();
  (async () => {
    try {
      const rows = await client.$queryRaw`SELECT 1 AS value`;
      assert.equal(rows[0].value, 1);
    } finally {
      await client.$disconnect();
    }
  })().catch(error => { console.error(error); process.exitCode = 1; });
'
echo "ĐẠT [$service]: Prisma SELECT 1"
