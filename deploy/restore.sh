#!/usr/bin/env bash
# Chỉ phục hồi thử sang DB mới _test và volume mới của project staging.
set -Eeuo pipefail
umask 077
cd "$(dirname "$(readlink -f "$0")")/.."
[[ "${EXAMAI_COMPOSE_PROJECT:-}" = examai-staging ]] || { echo 'Chỉ cho phép examai-staging' >&2; exit 1; }
target=${RESTORE_DATABASE:-examai_restore_test}
source_db=${EXAMAI_DATABASE:-examai_staging_test}
[[ "$target" =~ ^[a-zA-Z_][a-zA-Z0-9_]*_test$ && "$source_db" =~ ^[a-zA-Z_][a-zA-Z0-9_]*_test$ && "$target" != "$source_db" ]] || exit 1
: "${EXAMAI_ENV_FILE:?Cần tệp env staging ngoài repo}"
: "${RESTIC_REPOSITORY:?Cần repo restic local}"
[[ "$RESTIC_REPOSITORY" = /* ]] || { echo 'Kiểm thử này chỉ dùng restic local tuyệt đối' >&2; exit 1; }
compose=(docker compose -p examai-staging --env-file "$EXAMAI_ENV_FILE" -f compose.prod.yaml)
stage=$(mktemp -d)
trap 'rm -rf -- "$stage"' EXIT
start=$SECONDS
restic restore "${RESTIC_SNAPSHOT:-latest}" --tag examai-staging --target "$stage"
dump=$(find "$stage" -name database.dump -type f)
[[ $(printf '%s\n' "$dump" | wc -l) = 1 && -f "$dump" ]] || exit 1
dir=$(dirname "$dump")
(cd "$dir" && sha256sum -c SHA256SUMS)
# createdb không ghi đè DB đã có; thất bại thì dừng, không tự drop DB.
"${compose[@]}" exec -T db createdb -U examai "$target"
"${compose[@]}" exec -T db pg_restore -U examai -d "$target" --exit-on-error < "$dump"
for table in User Exam ExamCandidate Attempt AttemptQuestion AttemptAnswer Question; do
  sql="SELECT count(*) FROM \"$table\""
  expected=$("${compose[@]}" exec -T db psql -U examai -d "$source_db" -Atc "$sql")
  actual=$("${compose[@]}" exec -T db psql -U examai -d "$target" -Atc "$sql")
  [[ "$expected" = "$actual" ]] || { echo "Sai số dòng $table" >&2; exit 1; }
done
volume="examai-staging_restore_$(date +%s)"
docker volume create "$volume" >/dev/null
docker run --rm -i -v "$volume:/restore" alpine:3.22 sh -c 'cd /restore && tar xf -' < "$dir/uploads.tar"
mkdir "$stage/uploads-before" "$stage/uploads-after"
tar xf "$dir/uploads.tar" -C "$stage/uploads-before"
docker run --rm -v "$volume:/restore:ro" alpine:3.22 tar -C /restore -cf - . | tar xf - -C "$stage/uploads-after"
(cd "$stage/uploads-before" && find . -type f -exec sha256sum {} + | sort) > "$stage/before.sha256"
(cd "$stage/uploads-after" && find . -type f -exec sha256sum {} + | sort) > "$stage/after.sha256"
diff -u "$stage/before.sha256" "$stage/after.sha256"
echo "Phục hồi xác minh thành công; RTO=$((SECONDS-start))s; DB=$target; volume=$volume"
