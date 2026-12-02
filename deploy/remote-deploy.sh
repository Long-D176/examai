#!/usr/bin/env bash
# Script được CI gửi qua SSH; bí mật và cấu hình nằm sẵn trên host.
set -Eeuo pipefail
umask 077
tag=${1:?Cần git SHA}
prefix=${2:?Cần tiền tố GHCR}
[[ "$tag" =~ ^[0-9a-f]{40}$ && "$prefix" =~ ^ghcr.io/[a-z0-9._/-]+$ ]] || exit 1
cd /opt/examai
# Tệp shell quyền 600 chứa SMOKE_ORIGIN/EMAIL/PASSWORD_FILE, không đưa giá trị vào workflow.
. /etc/examai/deploy.env
: "${DEPLOY_ENVIRONMENT:?Cần staging hoặc production}"
case "$DEPLOY_ENVIRONMENT" in
  staging) project=examai-staging; database=examai_staging_test ;;
  production) project=examai-production; database=examai ;;
  *) exit 1 ;;
esac
[[ "$project" != examai_agent_handoff ]] || exit 1
export EXAMAI_COMPOSE_PROJECT=$project EXAMAI_DATABASE=$database
export EXAMAI_ENV_FILE=/etc/examai/runtime.env
export IMAGE_PREFIX=$prefix IMAGE_TAG=$tag
: "${SMOKE_ORIGIN:?Cần origin HTTPS}"
: "${SMOKE_EMAIL:?Cần tài khoản smoke}"
: "${SMOKE_PASSWORD_FILE:?Cần tệp mật khẩu ngoài repo}"
[[ "$SMOKE_ORIGIN" = https://* && -f "$SMOKE_PASSWORD_FILE" ]] || exit 1
# Cấu hình backup đã được tài khoản vận hành đặt quyền 600, không in env.
set -a
. /etc/examai/backup.env
set +a
compose=(docker compose -p "$project" --env-file "$EXAMAI_ENV_FILE" -f compose.prod.yaml -f deploy/compose.release.yaml)
state="/var/lib/examai/$DEPLOY_ENVIRONMENT-tag"
previous=$(cat "$state" 2>/dev/null || true)
[[ -z "$previous" || "$previous" =~ ^[0-9a-f]{40}$ ]] || exit 1
exec 9>"/var/lib/examai/$DEPLOY_ENVIRONMENT-deploy.lock"
flock -n 9 || { echo 'Có lượt deploy đang chạy' >&2; exit 1; }
changed=false
schema_changed=false
migration_count() {
  "${compose[@]}" exec -T db psql -U examai -d "$database" -tAc 'SELECT count(*) FROM _prisma_migrations WHERE finished_at IS NOT NULL' | tr -d '[:space:]'
}
rollback() {
  local code=$?
  trap - ERR
  if [[ "$changed" = true && -n "$previous" && "$schema_changed" = true ]]; then
    # Migration mới đã chạy: image cũ có thể không đọc được schema mới (vd đổi tên enum ADMIN → TECHNICIAN).
    # Không tự quay image; giữ bản mới để chẩn đoán và khôi phục DB thủ công bằng backup vừa tạo (deploy/restore.sh).
    echo 'Migration mới đã áp dụng: KHÔNG tự rollback image vì image cũ có thể không tương thích schema. Xem docs/ROLE_SPLIT_RUNBOOK.md mục rollback.' >&2
  elif [[ "$changed" = true && -n "$previous" ]]; then
    export IMAGE_TAG=$previous
    "${compose[@]}" up -d --no-build --no-deps api worker web
    # Bản trước có thể chưa có site Admin: thiếu image owner-web thì dừng site Admin thay vì chạy lệch phiên bản.
    "${compose[@]}" up -d --no-build --no-deps owner-web || "${compose[@]}" stop owner-web || true
    curl --fail --silent --show-error "$SMOKE_ORIGIN/api/v1/health/ready" >/dev/null || echo 'Rollback chưa healthy; cần xử lý sự cố' >&2
  fi
  echo 'Deploy thất bại; giữ log, không tự khôi phục DB hoặc xóa volume' >&2
  exit "$code"
}
trap rollback ERR
# Lần đầu chưa có dữ liệu phải bootstrap thủ công theo README; pipeline không bỏ qua backup.
bash deploy/backup.sh
"${compose[@]}" pull api worker web owner-web migrate
before_migrations=$(migration_count)
changed=true
# Coi như schema đã đổi ngay khi bắt đầu migrate: migrate lỗi giữa chừng cũng không được tự quay image.
schema_changed=true
"${compose[@]}" run --rm --no-deps migrate
[[ "$(migration_count)" != "$before_migrations" ]] || schema_changed=false
"${compose[@]}" up -d --no-build --wait api worker web owner-web caddy
# Caddy gắn từng tệp cấu hình (bind mount theo inode). Bước tar thay tệp bằng inode mới nên container cũ vẫn đọc bản cũ
# và `up -d` không thấy thay đổi. So nội dung trên host với nội dung container đang đọc; khác thì kiểm cú pháp rồi tạo lại.
caddy_files=(Caddyfile Caddyfile.local start.sh)
caddy_host_sum=$(cd deploy && cat Caddyfile Caddyfile.local caddy-start.sh | sha256sum | cut -d' ' -f1)
caddy_live_sum=$("${compose[@]}" exec -T caddy sh -c "cd /etc/caddy && cat ${caddy_files[*]} | sha256sum" | cut -d' ' -f1)
if [[ "$caddy_host_sum" != "$caddy_live_sum" ]]; then
  echo 'Cấu hình Caddy đã đổi: kiểm cú pháp rồi tạo lại container caddy'
  "${compose[@]}" run --rm --no-deps --entrypoint caddy caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null
  "${compose[@]}" up -d --no-build --no-deps --force-recreate --wait caddy
fi
curl --retry 5 --retry-delay 3 --retry-connrefused --fail --silent --show-error "$SMOKE_ORIGIN/api/v1/health/ready" >/dev/null
reply=$(mktemp)
trap 'rm -f -- "$reply"' EXIT
# Thân login đi qua stdin, không xuất mật khẩu/session trong command hoặc log.
jq -n --arg email "$SMOKE_EMAIL" --rawfile password "$SMOKE_PASSWORD_FILE" '{email:$email,password:($password|rtrimstr("\n"))}' |
  curl --fail --silent --show-error -H 'Content-Type: application/json' --data-binary @- "$SMOKE_ORIGIN/api/v1/auth/login" > "$reply"
jq -e '.user.id and (.user.mustChangePassword != true)' "$reply" >/dev/null
printf '%s\n' "$tag" > "$state"
trap - ERR
echo 'Deploy và smoke đã đạt'
