# WAL và mục tiêu RPO 15 phút

Claude đã chạy drill ngoài sandbox ngày 2026-11-26: backup full → mốc UTC giữa hai insert → restore theo thời điểm vào volume mới → promote; chỉ marker 1 còn lại, RTO 9 giây. Nguồn: `docs/security/CLAUDE_RUN_20261126.md`. Override build vòng 2 cần Claude chạy lại; RPO 15 phút còn phụ thuộc giám sát archive lag, backup mỗi đêm không đủ. `archive_timeout=60` không bảo đảm archive thành công nếu ổ đĩa đầy.

Chỉ thử trên project `examai-staging`, DB `examai_staging_test`, volume riêng **mới**, không dùng lại staging đang chạy. Override build `deploy/pitr/Dockerfile` đã có PostgreSQL 17 bookworm ghim digest của Claude và pgBackRest (drill cũ 2.60.1). Thư mục `/var/lib/pgbackrest` trong image thuộc postgres: volume rỗng nhận ownership ngay khi mount lần đầu. Không đổi image/db của project dev; không đè volume đang dùng cho thi.

Ví dụ Git Bash/Linux từ root repo, tệp env bí mật nằm ngoài repo:

```bash
export MSYS_NO_PATHCONV=1
# Git Bash dùng đường dẫn Windows cho --env-file.
staging_env='C:/path-outside-repo/staging.env'
c=(docker compose -p examai-staging --env-file "$staging_env" -f compose.prod.yaml -f deploy/pitr/compose.pitr.yaml)
"${c[@]}" build db
"${c[@]}" up -d --wait db
"${c[@]}" exec -T db stat -c '%U:%G' /var/lib/pgbackrest  # phải postgres:postgres
"${c[@]}" exec -T -u postgres db pgbackrest --stanza=examai stanza-create
"${c[@]}" exec -T -u postgres db pgbackrest --stanza=examai check
"${c[@]}" exec -T db psql -U examai -d examai_staging_test -v ON_ERROR_STOP=1 -c 'CREATE TABLE pitr_probe(id int primary key);'
"${c[@]}" exec -T -u postgres db pgbackrest --stanza=examai --type=full backup
"${c[@]}" exec -T db psql -U examai -d examai_staging_test -v ON_ERROR_STOP=1 -c 'INSERT INTO pitr_probe VALUES (1);'
target=$("${c[@]}" exec -T db psql -U examai -d examai_staging_test -Atc "SELECT to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD HH24:MI:SS.US') || '+00';" | tr -d '\r')
sleep 1
"${c[@]}" exec -T db psql -U examai -d examai_staging_test -v ON_ERROR_STOP=1 -c 'INSERT INTO pitr_probe VALUES (2); SELECT pg_switch_wal();'
"${c[@]}" exec -T -u postgres db pgbackrest --stanza=examai check
# Kiểm archive đã hoàn tất trước khi phục hồi, failed_count không tăng.
"${c[@]}" exec -T db psql -U examai -d examai_staging_test -c 'SELECT last_archived_wal,last_archived_time,failed_count,last_failed_wal,last_failed_time FROM pg_stat_archiver;'
restore_volume="examai-staging_pitr_restore_$(date +%s)"
docker volume create "$restore_volume"
docker run --rm -u root -v "$restore_volume:/restore" examai-staging-pitr:local sh -ec 'test -z "$(ls -A /restore)"; chown postgres:postgres /restore; chmod 700 /restore'
docker run --rm -u postgres -v "$restore_volume:/restore" -v examai-staging_wal_archive:/var/lib/pgbackrest:ro -v "$PWD/deploy/pitr/pgbackrest.conf:/etc/pgbackrest/pgbackrest.conf:ro" examai-staging-pitr:local pgbackrest --stanza=examai --pg1-path=/restore --type=time --target="$target" --target-action=promote restore
docker run -d --name examai-staging-pitr-restore -e PGDATA=/restore -v "$restore_volume:/restore" -v examai-staging_wal_archive:/var/lib/pgbackrest:ro -v "$PWD/deploy/pitr/pgbackrest.conf:/etc/pgbackrest/pgbackrest.conf:ro" examai-staging-pitr:local postgres -c archive_mode=off
# Đợi pg_isready rồi kiểm: f và chỉ hàng 1, tuyệt đối không hàng 2.
docker exec examai-staging-pitr-restore pg_isready -U examai -d examai_staging_test
docker exec examai-staging-pitr-restore psql -U examai -d examai_staging_test -c 'SELECT pg_is_in_recovery(); TABLE pitr_probe;'
```

Đo RTO từ lúc bắt đầu restore đến khi truy vấn xác nhận đạt. Nếu khôi phục lâu, chờ pg_isready trước truy vấn; không coi exit lỗi của lần kiểm sớm là mất dữ liệu. Sau khi nghiệm thu, xác minh nhãn/tên container và volume mới bằng inspect trước khi dọn; không xóa volume source khi chưa giữ bằng chứng.

1. Dựng staging rỗng với override này (không nâng chế độ WAL trên volume đang dùng cho thi). Lưu env ngoài repo. Mọi lệnh dưới hiểu `$c` là `docker compose -p examai-staging --env-file /tmp/examai-staging.env -f compose.prod.yaml -f deploy/pitr/compose.pitr.yaml`.
2. `$c exec -u postgres db pgbackrest --stanza=examai stanza-create`; `$c exec -u postgres db pgbackrest --stanza=examai check`; `$c exec -u postgres db pgbackrest --stanza=examai --type=full backup`. Kiểm ownership archive volume là postgres; không chmod 777.
3. Trong `examai_staging_test`, tạo bảng tổng hợp `pitr_probe(id int primary key)` rồi insert 1. Dùng `SELECT clock_timestamp()` lấy mốc UTC sau commit. Chờ sang giây tiếp theo, insert 2. Chạy `SELECT pg_switch_wal()` bằng tài khoản quản trị staging và đợi `pg_stat_archiver.last_archived_time` mới hơn mốc đó. Ghi giờ/mã WAL, không ghi dữ liệu học liệu.
4. Tạo volume **mới** `examai-staging_pitr_restore`, không mount volume source vào lệnh restore. Dùng cùng image/digest, user postgres, mount archive volume read-only và config read-only; chạy `pgbackrest --stanza=examai --pg1-path=/restore --type=time --target='<mốc UTC>' --target-action=promote restore`. Thư mục `/restore` phải rỗng và thuộc postgres. Không dùng `--delta` lên dữ liệu gốc.
5. Khởi động container riêng `examai-staging-pitr-restore`, `PGDATA=/restore`, chỉ volume restore, không publish cổng và không nhận kết nối app. `docker exec ... psql -U examai -d examai_staging_test -c 'TABLE pitr_probe'`: chỉ có 1, không có 2. So số dòng User/Exam/Attempt và điểm snapshot ở mốc backup, ghi RTO. Kiểm `pg_is_in_recovery() = false` sau promote.
6. Giữ log và metadata backup/WAL để kiểm chứng. Chỉ xóa container/volume thử có tiền tố chính xác `examai-staging` sau khi đã xác minh tên bằng `docker inspect`. Dọn staging bằng đúng `-p examai-staging`.

Production cần kho archive khác host, mã hóa và credential ngoài repo; người vận hành phải cấp đích lưu, dung lượng/retention, khóa và kênh cảnh báo. Chạy `pgbackrest check` định kỳ; cảnh báo nếu archive lag >5 phút hoặc `pg_stat_archiver.failed_count` **tăng so với mẫu trước**. Claude ghi nhận failed_count=4 do volume archive chưa chown; không bỏ qua lỗi permission, kiểm owner postgres trước stanza-create. Bộ đếm lịch sử khác 0 không đồng nghĩa lỗi mới: so last_failed_time và tốc độ tăng; không reset bộ đếm để che lỗi. Dừng admission nếu nguy cơ vượt RPO đã duyệt. Khôi phục luôn vào host/volume mới trước khi chuyển traffic.
