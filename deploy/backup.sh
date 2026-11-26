#!/usr/bin/env bash
# Sao lưu mã hóa; không đưa .env vào bản sao lưu.
set -Eeuo pipefail
umask 077
cd "$(dirname "$(readlink -f "$0")")/.."
: "${RESTIC_REPOSITORY:?Cần RESTIC_REPOSITORY}"
if [[ -z "${RESTIC_PASSWORD_FILE:-}" && -z "${RESTIC_PASSWORD:-}" ]]; then
  echo 'Cần RESTIC_PASSWORD_FILE hoặc RESTIC_PASSWORD' >&2
  exit 1
fi
project=${EXAMAI_COMPOSE_PROJECT:-examai-production}
[[ "$project" != examai_agent_handoff ]] || { echo 'Không dùng project đang chạy local' >&2; exit 1; }
database=${EXAMAI_DATABASE:-examai}
[[ "$database" =~ ^[a-zA-Z_][a-zA-Z0-9_]*$ ]] || exit 1
if [[ "$project" = examai-staging && "$database" != *_test ]]; then echo 'Staging bắt buộc DB _test' >&2; exit 1; fi
compose=(docker compose -p "$project" --env-file "${EXAMAI_ENV_FILE:-.env.production}" -f compose.prod.yaml)
stage=$(mktemp -d "${TMPDIR:-/tmp}/examai-backup.XXXXXXXX")
trap 'rm -rf -- "$stage"' EXIT
# Khóa chống hai cron sao lưu cùng lúc; thư mục do tài khoản vận hành sở hữu.
exec 9>"${EXAMAI_BACKUP_LOCK:-/tmp/examai-backup.lock}"
flock -n 9 || { echo 'Đang có tác vụ sao lưu khác' >&2; exit 1; }
"${compose[@]}" exec -T db pg_dump -U examai -d "$database" -Fc > "$stage/database.dump"
test -s "$stage/database.dump"
"${compose[@]}" exec -T db pg_restore --list < "$stage/database.dump" > /dev/null
# Đọc volume qua API đang chạy, không tạo/dừng/restart container.
"${compose[@]}" exec -T api tar -C /app/uploads -cf - . > "$stage/uploads.tar"
tar -tf "$stage/uploads.tar" > /dev/null
(cd "$stage" && sha256sum database.dump uploads.tar > SHA256SUMS)
restic backup --tag "$project" "$stage"
restic forget --tag "$project" --group-by tags --keep-daily 7 --keep-weekly 4 --keep-monthly 12 --prune
echo 'Đã sao lưu và áp dụng lưu giữ restic'
