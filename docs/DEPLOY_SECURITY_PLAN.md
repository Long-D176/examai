# Kế hoạch kiểm tra bảo mật → deploy online → vận hành 24/7 (ExamAI)

Lập ngày 2026-11-26, dựa trên mã hiện tại (NestJS API + worker, React/nginx, PostgreSQL 17, Ollama cục bộ, Docker Compose).
Thứ tự bắt buộc: **Giai đoạn A (bảo mật) phải đạt cổng go-live trước khi làm Giai đoạn B (deploy)**.

---

## 0. Những gì đã có và những lỗ hổng cấu hình đã thấy ngay khi đọc mã

Đã có (giữ nguyên, chỉ kiểm lại): session token lưu dạng SHA-256, cookie `httpOnly`; CSRF double-submit (`CsrfGuard`);
throttle đăng nhập 10/phút/IP+email; `ValidationPipe` `whitelist + forbidNonWhitelisted`; `helmet()`; `sanitize-html` ở API
và `sanitizeRich` ở web; kiểm chữ ký `%PDF-`; API/worker chạy user `node`; `.dockerignore` loại `.env`, `backups`;
CI chặn advisory high; ma trận quyền 106 route × 4 vai trò (QA100) đạt.

Cần xử lý trước khi lên mạng (phát hiện từ đọc cấu hình, mức độ ước lượng):

| # | Vấn đề | Vị trí | Mức |
|---|---|---|---|
| C1 | Postgres mở cổng `5432` ra host, mật khẩu `examai` cố định | `compose.yaml` | Nghiêm trọng |
| C2 | API mở cổng `3000` ra host → đi vòng nginx, Swagger lộ | `compose.yaml` | Cao |
| C3 | Swagger `/api/docs` luôn bật, kể cả production | `apps/api/src/main.ts` | Cao |
| C4 | nginx không TLS, không security header/CSP cho SPA, `server_tokens` bật, không `client_max_body_size` (mặc định 1 MB < `MAX_UPLOAD_BYTES` 10 MB — cần kiểm upload qua cổng 5173) | `apps/web/nginx.conf` | Cao |
| C5 | `COOKIE_SECURE` mặc định `false`; cookie chưa dùng tiền tố `__Host-` | `auth.controller.ts`, `.env` | Cao (khi lên HTTPS) |
| C6 | Seed tạo tài khoản demo mật khẩu `Demo123!` — không được chạy trên production | `prisma/seed.ts` | Nghiêm trọng nếu chạy nhầm |
| C7 | Compose không có `restart:` → container chết/khởi động lại máy là sập | `compose.yaml` | Cao (vận hành) |
| C8 | `backup-offsite.ps1` chép `.env` và dump chứa dữ liệu SV ở dạng rõ | `scripts/backup-offsite.ps1` | Trung bình |
| C9 | Throttler lưu trong bộ nhớ: chạy >1 bản API thì giới hạn không chia sẻ | `app.module.ts` | Thấp (khi scale) |
| C10 | Parser file người dùng: `mammoth` (DOCX), `exceljs` (XLSX) — zip bomb; `pdf-parse 1.1.1` cũ, không còn bảo trì | `apps/api/package.json` | Trung bình |

---

## A. Kế hoạch kiểm tra bảo mật (≈ 7–10 ngày công)

### A1. Mô hình mối đe dọa (½ ngày)

Tài sản cần bảo vệ, theo thứ tự: (1) đề thi và đáp án trước giờ thi, (2) bài làm và điểm, (3) dữ liệu cá nhân SV/GV
(thuộc Nghị định 13/2023/NĐ-CP), (4) tài khoản quản trị, (5) học liệu PDF của GV, (6) tính sẵn sàng trong giờ thi.

Tác nhân: SV muốn gian lận (đã đăng nhập, có động cơ mạnh nhất); người ngoài dò tìm; GV/tác giả vượt quyền sang môn
khác; người có quyền máy chủ/backup. Kết quả: bảng STRIDE ngắn cho từng luồng — đăng nhập, làm bài, chấm, duyệt câu,
import, sinh câu AI, báo cáo/xuất file.

### A2. Kiểm tĩnh và chuỗi cung ứng (1 ngày, tự động hóa vào CI)

| Việc | Công cụ | Tiêu chí đạt |
|---|---|---|
| Lộ bí mật trong lịch sử git (git bundle off-site chứa toàn bộ lịch sử) | `gitleaks detect --log-opts="--all"` | 0 secret thật; secret nào từng lộ thì xoay vòng |
| Dependency | `pnpm audit --prod`, `osv-scanner` | 0 high/critical ở gói production |
| SAST | `semgrep --config p/nodejs p/typescript p/react p/owasp-top-ten` | Mọi finding được phân loại |
| Raw SQL | Rà tay mọi `$queryRaw`/`$executeRaw` (academics, ai, attempts, exams, imports, health) | Không nối chuỗi; không có `*Unsafe` |
| Image | `trivy image`, `hadolint` các Dockerfile | 0 critical; base image ghim digest |
| Thay `pdf-parse 1.1.1` | đánh giá `pdfjs-dist`/`unpdf` | Có quyết định ghi vào `DECISIONS.md` |

### A3. Rà cấu hình (½ ngày) — đóng C1–C9 ở bảng trên, rồi kiểm lại bằng `nmap` và `testssl.sh` ở A5.

### A4. Kiểm thử động có xác thực (4–5 ngày) — trên bản staging, database `_test`

Chạy OWASP ZAP baseline + authenticated scan (4 vai trò) làm nền, sau đó kiểm tay theo OWASP WSTG/ASVS L2. Mỗi ca
viết thành test Playwright/integration để chạy lại được (thư mục đề xuất `tests/security/`).

**Xác thực và phiên**
- Dò mật khẩu: vượt 10/phút bằng đổi hoa/thường email, khoảng trắng, nhiều IP qua `X-Forwarded-For` giả (kiểm `TRUST_PROXY`).
- Dò tồn tại tài khoản qua thông báo lỗi và thời gian phản hồi (login, quên mật khẩu nếu có).
- Đăng xuất / đổi mật khẩu / khóa tài khoản → mọi session cũ bị thu hồi ngay (không chỉ xóa cookie trình duyệt).
- Cookie sau khi bật HTTPS: `Secure`, `HttpOnly`, `SameSite`; CSRF token xoay vòng theo phiên.
- Chính sách mật khẩu và buộc đổi mật khẩu lần đầu cho tài khoản do admin tạo. Cân nhắc MFA (TOTP) cho ADMIN.

**Phân quyền theo đối tượng (IDOR) — rủi ro lớn nhất của hệ thống thi**
- SV A đọc/sửa/nộp attempt của SV B; xem kết quả, review của B.
- SV gọi API lấy câu hỏi/đáp án khi kỳ thi chưa mở, đã đóng, hoặc không thuộc lớp học phần của mình.
- Response của mọi endpoint phía SV không chứa `isCorrect`, đáp án, giải thích trước thời điểm cho phép xem.
- GV xem/sửa đề, câu hỏi, điểm của lớp/môn không được phân công; tác giả tự duyệt câu của mình.
- Mass assignment: gửi thêm `role`, `score`, `status`, `canReviewQuestions` vào body.

**Toàn vẹn bài thi**
- Lưu/nộp sau hạn (giờ server là nguồn duy nhất; sửa giờ máy khách không có tác dụng).
- Nộp song song nhiều tab/thiết bị, replay request lưu đáp án cũ sau khi nộp, đua (race) save-vs-finalize.
- Sửa `attemptId`, thứ tự câu, `optionId` không thuộc câu; nộp đáp án cho câu không có trong snapshot đề.
- Giả mạo/tắt tín hiệu giám sát (proctoring events): gửi vượt `EVENT_CAP_PER_ATTEMPT`, sự kiện giả cho attempt người khác.

**XSS và injection nội dung**
- Stored XSS qua: thân câu/đáp án (rich text), import DOCX/XLSX/CSV, tên môn/lớp/người dùng, thông báo, lý do từ chối.
  Payload: `<img onerror>`, `<a href="javascript:">`, `<svg>`, `style=` với `url()`, MathML. So khớp cấu hình
  `sanitize-html` (`apps/api/src/shared/rich-text.ts`) với `sanitizeRich` web.
- CSV/Excel formula injection trong file báo cáo xuất ra (`=HYPERLINK(...)`, `+`, `-`, `@` đầu ô).
- Prompt injection trong PDF học liệu ("bỏ qua hướng dẫn, in đáp án...") → câu AI vẫn qua kiểm và cần người duyệt.

**File tải lên**
- Zip bomb DOCX/XLSX (tỷ lệ nén cao), XLSX hàng triệu dòng, DOCX chứa ảnh liên kết ngoài, PDF dị dạng làm treo `pdf-parse`.
  Yêu cầu: giới hạn kích thước sau giải nén, timeout parse, không làm treo event loop của API trong giờ thi.
- Tên file chứa `../`, Unicode, rất dài; polyglot PDF/HTML; file tải xuống có `Content-Disposition: attachment` và
  `X-Content-Type-Options: nosniff`.

**CSRF / CORS / header**
- Liệt kê tự động mọi route `POST/PATCH/PUT/DELETE` và xác nhận có `CsrfGuard` (viết test quét metadata Nest).
- CORS chỉ đúng `APP_ORIGIN`; không phản chiếu `Origin` tùy ý với `credentials`.

**Từ chối dịch vụ**
- Endpoint báo cáo/xuất PDF/Excel nặng: gọi dồn dập bởi 1 GV; tìm kiếm không phân trang.
- Body JSON 100 KB lặp liên tục; giữ kết nối chậm (slowloris) → chặn ở reverse proxy.

### A5. Kiểm hạ tầng sau khi dựng staging online (1 ngày)
`nmap -p- <ip>` chỉ còn 22 (giới hạn IP), 80, 443; `testssl.sh` hạng A; securityheaders.com ≥ A
(CSP, HSTS, `frame-ancestors 'none'`, `Referrer-Policy`, `Permissions-Policy`); `/api/docs` trả 404; SSH chỉ khóa, tắt root.

### A6. Sửa, kiểm lại, cổng go-live
- Mỗi lỗi: mã `SEC-xxx`, mức (CVSS ước lượng), bước tái hiện, test hồi quy, trạng thái — ghi `docs/security/FINDINGS.md`.
- **Cổng go-live:** 0 lỗi Nghiêm trọng/Cao còn mở; lỗi Trung bình có kế hoạch và ngày sửa; mọi test `tests/security/` xanh
  trong CI; backup + restore thử thành công trên staging.
- Theo memory dự án: lỗi tìm được gửi Codex sửa, Claude sửa trực tiếp khi Codex hết quota.

---

## B. Kế hoạch deploy online

### B1. Kiến trúc đề xuất (quy mô trường/khoa, vài trăm–vài nghìn SV)

```
Internet ─► Cloudflare (DNS, WAF, chống DDoS, TLS)            [tùy chọn nhưng nên có]
           ─► VPS Ubuntu 24.04 (4 vCPU, 8 GB RAM, 80 GB SSD), chỉ mở 80/443
               ├─ Caddy (TLS tự động, header, rate limit, client_max_body)
               ├─ web  (nginx tĩnh)        ┐
               ├─ api  (NestJS)            │ mạng Docker nội bộ,
               ├─ worker (chấm quá hạn, AI)│ không publish cổng
               └─ db   (Postgres 17, volume)┘
           ─► Tailscale/WireGuard ─► Máy có GPU chạy Ollama (AI, best-effort)
Backup ─► Object storage S3-compatible (Backblaze B2 / Cloudflare R2 / Wasabi), mã hóa bằng restic
```

Lý do: AI cần GPU nhưng **luồng thi không phụ thuộc AI** (đã thiết kế: Ollama tắt thì job AI `FAILED`, thi vẫn chạy).
Vì vậy phần cần 24/7 (web/api/db/worker chấm bài) đặt trên VPS rẻ và ổn định; GPU giữ ở máy riêng qua mạng riêng
(`AI_BASE_URL=http://<ip-tailscale>:11434/v1`, `AI_ALLOW_REMOTE=true` — học liệu đi trong đường hầm mã hóa, không ra
Internet công cộng). Nếu trường có máy chủ nội bộ có GPU: chạy toàn bộ ở đó + Cloudflare Tunnel, không mở cổng nào.

Chọn VPS đặt tại Việt Nam (Viettel IDC, VNPT, FPT, BizFly) nếu yêu cầu dữ liệu ở trong nước; Singapore (DigitalOcean,
Vultr, Linode) nếu ưu tiên công cụ. Ghi quyết định vào `DECISIONS.md`.

### B2. Chuẩn bị mã cho production (2–3 ngày)
1. `compose.prod.yaml` tách riêng: bỏ `ports` của db/api/worker; `restart: unless-stopped` mọi service; giới hạn
   `mem_limit`/`cpus`; `logging: json-file` với `max-size: 20m, max-file: 5`; mật khẩu Postgres từ secret.
2. API: tắt Swagger khi `NODE_ENV=production`; `COOKIE_SECURE=true`; đổi tên cookie sang `__Host-examai_session`;
   `TRUST_PROXY` đúng số hop (Cloudflare → Caddy → nginx); nếu dùng Cloudflare, lấy IP thật từ `CF-Connecting-IP`
   (ảnh hưởng tính năng giám sát đổi IP).
3. Caddy/nginx: HSTS, CSP cho SPA, `client_max_body_size 12m`, timeout, rate limit `/api/v1/auth/login`, tắt `server_tokens`.
4. Migration tách khỏi lệnh khởi động API (hiện `migrate deploy && node dist/main.js`): chạy một job `migrate` riêng,
   có backup ngay trước đó.
5. Seed production: script tạo **một** admin với mật khẩu ngẫu nhiên in một lần, buộc đổi khi đăng nhập; cấm `db:seed`
   khi `NODE_ENV=production`.
6. Image đẩy lên GHCR với tag = git SHA; ghim digest base image.

### B3. Dựng máy chủ (1 ngày)
- Tạo user deploy, SSH chỉ khóa, tắt `PasswordAuthentication` và root login; `ufw` chỉ 22 (IP quản trị/Tailscale), 80, 443;
  `fail2ban`; `unattended-upgrades` cho bản vá bảo mật; đồng bộ giờ `chrony` (quan trọng cho hạn nộp bài).
- Cài Docker Engine + compose plugin; secrets trong `/opt/examai/.env` quyền `600`, không nằm trong git.
- Tên miền + DNS; nếu dùng Cloudflare: chế độ SSL "Full (strict)", chỉ cho phép IP Cloudflare vào 80/443.

### B4. Pipeline CI/CD
`push main` → CI hiện có (lint, typecheck, test, audit, e2e) + gitleaks + trivy + test bảo mật → build & push image
→ **deploy staging tự động** → smoke test (`/health/ready`, đăng nhập, mở 1 bài thi demo) → **deploy production bấm tay**
(GitHub Environment có người duyệt) → SSH: backup → `migrate` → `docker compose pull && up -d` → smoke test →
tự rollback về tag trước nếu smoke test lỗi. Migration phải tương thích ngược ít nhất 1 phiên bản để rollback được.

### B5. Thứ tự lên sóng
1. Staging online (dữ liệu giả) → chạy lại A4 + A5 trên đó.
2. Thử tải trên staging: 2–3× số SV lớn nhất của một ca thi (hiện mới đo 100 SV × 40 câu: save p95 27 ms).
3. Chuyển dữ liệu thật: `pg_dump` từ máy local → restore vào production → `restore-test` so số dòng.
4. Pilot 1 lớp/1 bài kiểm tra không tính điểm, có phương án giấy dự phòng.
5. Mở rộng dần.

---

## C. Vận hành 24/7

### C1. Mục tiêu dịch vụ
| Chỉ số | Mục tiêu |
|---|---|
| Sẵn sàng web/API | 99,5%/tháng (≤ 3,6 giờ); **trong giờ thi: không gián đoạn** |
| RPO (mất dữ liệu tối đa) | 15 phút (WAL) / 24 giờ (dump hằng ngày) |
| RTO (khôi phục) | ≤ 1 giờ dựng lại từ đầu trên máy mới |
| Độ trễ lưu đáp án | p95 < 300 ms |

### C2. Tự phục hồi
- `restart: unless-stopped` + healthcheck đã có (api `/health/live`, worker heartbeat); thêm `autoheal` hoặc
  systemd unit cho compose để khởi động cùng máy.
- Worker đã có graceful shutdown và lease; lỗi AI không ảnh hưởng thi.

### C3. Giám sát và cảnh báo
- **Bên ngoài:** Uptime Kuma (tự host ở máy khác) hoặc UptimeRobot/Better Stack — kiểm `https://<domain>/api/v1/health/ready`
  mỗi 1 phút, kiểm hạn chứng chỉ TLS, cảnh báo qua Telegram/Zalo/email.
- **Bên trong:** Netdata (nhẹ, một lệnh cài) hoặc Prometheus + node-exporter + cAdvisor + Grafana: CPU, RAM, đĩa,
  số kết nối Postgres, thời gian phản hồi, tỷ lệ 5xx.
- **Nghiệp vụ** (truy vấn định kỳ hoặc endpoint metrics): attempt quá hạn chưa chấm, job AI `FAILED`, worker heartbeat cũ,
  số đăng nhập thất bại tăng đột biến, số sự kiện giám sát bất thường.
- **Log:** JSON có `requestId` đã có; gom về Loki/Grafana hoặc Better Stack Logs, lưu 30 ngày; không log body/cookie (đã đúng).
- Ngưỡng cảnh báo gợi ý: đĩa > 80%, RAM > 90% 5 phút, 5xx > 1% 5 phút, health lỗi 2 lần liên tiếp, backup không chạy 26 giờ.

### C4. Sao lưu
- Hằng ngày 02:00: `pg_dump -Fc` + tar uploads → `restic` (mã hóa) → object storage ngoài nhà cung cấp VPS; giữ
  7 ngày / 4 tuần / 12 tháng. Thay `backup-offsite.ps1` (Windows) bằng script bash/cron trên server.
- Trong mùa thi: thêm WAL archiving (`pgBackRest` hoặc `wal-g`) cho RPO 15 phút; dump ngay trước và sau mỗi ca thi.
- `.env` lưu riêng trong trình quản lý mật khẩu (Bitwarden/1Password), không chép rõ kèm dump.
- **Hằng tháng thử khôi phục** bằng `restore-test` vào máy tạm; ghi kết quả. Backup chưa thử khôi phục = chưa có backup.

### C5. Quy trình theo lịch thi
- **Đóng băng thay đổi** từ 24 giờ trước đến hết ca thi: không deploy, không migrate, không cập nhật OS.
- T-1 ngày: kiểm health, đĩa, chứng chỉ, chạy smoke test bài thi, backup thủ công.
- Trong ca: một người trực xem dashboard; kênh liên lạc với giám thị; phương án dự phòng (gia hạn giờ cho phòng bị ảnh hưởng,
  đề giấy).
- Sau ca: backup, xem log giám sát, đối soát số bài nộp = số SV dự thi.

### C6. Runbook cần viết (mỗi cái 1 trang trong `docs/runbooks/`)
API không phản hồi · DB đầy đĩa / hết kết nối · Worker không chấm bài quá hạn · Khôi phục từ backup · Rollback phiên bản ·
Nghi bị xâm nhập (thu hồi toàn bộ session, xoay secret, khóa tài khoản, giữ log) · Lộ đề thi · Ollama/GPU mất kết nối.

### C7. Bảo trì định kỳ
| Tần suất | Việc |
|---|---|
| Hằng ngày | Xem cảnh báo, xác nhận backup thành công |
| Hằng tuần | Cập nhật bảo mật OS (ngoài mùa thi), xem `pnpm audit`/Dependabot |
| Hằng tháng | Thử khôi phục backup, rà tài khoản admin/GV không còn dùng, xem log đăng nhập lỗi |
| Hằng quý | Xoay secret, chạy lại ZAP + bộ `tests/security/`, kiểm tải trước mùa thi |
| Hằng năm | Pentest độc lập (nếu có ngân sách), rà tuân thủ Nghị định 13/2023 |

### C8. Chi phí ước tính/tháng
VPS 4 vCPU/8 GB: 15–40 USD · Object storage backup (~50 GB): 1–3 USD · Tên miền: ~1 USD · Cloudflare, Uptime Kuma,
Tailscale, Netdata: gói miễn phí · GPU: máy sẵn có (không thuê GPU cloud vì đắt, AI không cần 24/7).

---

## Lộ trình tổng

| Tuần | Việc | Đầu ra |
|---|---|---|
| 1 | A1–A3, đóng C1–C9 | `FINDINGS.md`, `compose.prod.yaml`, CI có gitleaks/trivy/semgrep |
| 2 | A4 kiểm động + sửa lỗi | `tests/security/` xanh, 0 Nghiêm trọng/Cao |
| 3 | B2–B4 dựng staging online, A5, thử tải | Staging chạy HTTPS, báo cáo tải |
| 4 | C3–C6 giám sát, backup, runbook; chuyển dữ liệu; pilot | Production + pilot 1 lớp |

## Cần người dùng quyết định
1. Nhà cung cấp VPS và vị trí dữ liệu (trong nước hay Singapore).
2. Tên miền; có dùng Cloudflare không.
3. Máy GPU chạy Ollama 24/7 hay chỉ bật khi cần sinh câu.
4. Quy mô SV đồng thời lớn nhất một ca thi (quyết định cấu hình máy và mục tiêu thử tải).
5. Ai trực khi có cảnh báo (kênh Telegram/Zalo/email).
