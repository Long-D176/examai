# Kiểm chứng staging và các mục bị sandbox chặn

Không thao tác project dev `examai_agent_handoff`, cổng 5173/3000/5432 hoặc DB `examai`. Mọi staging dùng `-p examai-staging`, DB `examai_staging_test`, env bí mật trong temp ngoài repo. `deploy/staging.ps1` tạo mật khẩu ngẫu nhiên, up/seed/verify rồi `down -v` staging trong finally, trừ khi có `-KeepRunning` (giữ cả env temp và in đường dẫn để người vận hành cleanup sau). Không redirect bootstrap password vào log. Git Bash dùng `MSYS_NO_PATHCONV=1`, --env-file dạng `C:/...`; không có flock, xem README phần backup/restore.

## T07

`powershell -NoProfile -File deploy/staging.ps1` chạy smoke ready/HSTS/Swagger/cookie Host+Secure+HttpOnly/upload PDF tổng hợp 5 MiB, negative config và kill/restart API. Tệp env được xóa sau lượt; lỗi Docker không được coi là negative-config đạt (trước đó up/ready phải đạt).

Khi runtime có sẵn: đọc `docker compose ... ps --format json`, `docker inspect` PortBindings từng container; db/api/worker/web không publish, Caddy chỉ 127.0.0.1:8080/8443. Cổng dev cũ vẫn mở không phải do staging mở thêm: so chênh lệch trước/sau, không tắt stack cũ để làm đẹp kết quả.

IP: tạo attempt demo staging bằng student qua HTTPS, đọc `Attempt.startIp` trên `examai_staging_test`. Gửi thêm X-Forwarded-For giả tới Caddy: IP phải không đổi theo header giả. So IP peer thực mà Caddy nhận với nginx/API và TRUST_PROXY=2. Docker Desktop có thể NAT mất IP nguồn: khi đó chưa đạt IP và phải chạy lại trên Linux staging; không tin header client để lấp hạn chế này.

## T08–T12

Tạo script PowerShell nhận `-EnvFile`, truyền vào `deploy/staging.ps1 -VerifyScript <tệp>` để các bước sau chạy trước finally dọn staging. Không dùng env/mật khẩu cố định trong repo.

- T08: giữ staging bằng `-KeepRunning`; đặt `ZAP_OPENAPI_SOURCE` là schema local hoặc `http://127.0.0.1:<cổng-API-test-riêng>/api/docs-json`, xác minh server đó dùng DB `_test`. Ví dụ schema Claude `output/security-scan/openapi.json` chỉ tái dùng nếu khớp mã hiện tại; ưu tiên sinh schema mới. `bash deploy/security-dynamic.sh` dùng namespace `container:examai-staging-caddy-1` + sidecar alpine:3.22.2 socat 8443→443, tự cleanup sidecar. Baseline/full/API ba role, bỏ auth login/logout/change-password khỏi schema; hook API xác thực đích localhost cố định. Không cần host networking, không truy cập API dev cổng 3000. Báo cáo mới `output/security-scan-r2/`; ZAP exit 2 là WARN phải phân loại, FAIL/lỗi công cụ trả lỗi. TLS internal không trusted là dự kiến; không tắt xác minh TLS production.
- T09: `powershell -NoProfile -ExecutionPolicy Bypass -File scripts/codex-qa100/run-qa100.ps1 -VerifyOnly -NoBackup`; phải 100/100 và X01 0 sai lệch. Không sửa rubric/runner. SEC-001 đã cho tự duyệt có audit; fixture tài khoản admin tạo phải đổi mật khẩu qua API trước nghiệp vụ.
- T10: trên Linux có restic đã duyệt, tạo repo local ngoài source và `RESTIC_PASSWORD_FILE` quyền 600, `restic init`; export `EXAMAI_COMPOSE_PROJECT=examai-staging EXAMAI_DATABASE=examai_staging_test EXAMAI_ENV_FILE=<EnvFile> RESTIC_REPOSITORY=<repo local tuyệt đối>`; `bash deploy/backup.sh` rồi `bash deploy/restore.sh`. Script tạo DB/volume mới, so số dòng/checksum, đo RTO; không restore đè.
- T11: override và drill `deploy/pitr/README.md`: marker trước mốc có, marker sau mốc không có; giữ metadata WAL/RTO.
- T12: `deploy/monitoring/compose.monitoring.yaml`; thử ADMIN metrics, heartbeat worker cũ, ready outage và cảnh báo từ máy độc lập theo `deploy/monitoring/README.md`.

## T06/T13

Sau build staging: `powershell -NoProfile -File scripts/security-scan.ps1` (mặc định `output/security-scan-r2`, UTF-8, stdout JSON tách stderr). Gitleaks dùng `.gitleaks.toml`; OSV v2 `scan source --lockfile=/src/pnpm-lock.yaml --format=json`. Log lỗi môi trường không phải báo cáo sạch. `docker run --rm -v "${PWD}:/repo" -w /repo rhysd/actionlint:1.7.7` kiểm workflow. `bash -n deploy/remote-deploy.sh` chỉ kiểm cú pháp, chưa xác minh SSH/GHCR/rollback runtime. Trivy 0.67.2, hadolint v2.12.0, OSV v2.2.4; kiểm image runtime api/worker không còn /usr/local/lib/node_modules/{npm,corepack}, npm/npx/yarn/corepack không có trong PATH; tools vẫn dùng build stage.

Cần người vận hành cung cấp cho go-live: VPS staging/production độc lập, DNS/tên miền, firewall, TLS công khai, GHCR/SSH/host key đã xác minh, GitHub Environment required reviewers, backup ngoài host/khóa, máy giám sát/kênh cảnh báo. Không push, deploy công khai hoặc tạo secret trong nhiệm vụ này.
