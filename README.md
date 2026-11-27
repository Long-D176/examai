# ExamAI

Hệ thống thi trắc nghiệm có giao diện tiếng Việt cho admin, giảng viên và thí sinh: ngân hàng câu hỏi có duyệt, kỳ thi có chống gian lận, chấm điểm, báo cáo, và AI sinh câu hỏi chờ duyệt. Gồm NestJS API, worker, React SPA, PostgreSQL; chạy bằng Docker Compose.

Tài liệu chi tiết (sản phẩm, kiến trúc, cơ sở dữ liệu, API, vận hành, quyết định, hướng dẫn deploy) nằm trong `docs/`, chỉ giữ ở máy phát triển và không đưa lên GitHub. Trên repo có [hướng dẫn deploy](deploy/README.md) và API mô tả bằng Swagger tại `/api/docs` khi chạy.

## Bắt đầu chạy local

Yêu cầu Node 22+ (`.nvmrc`), pnpm và Docker Desktop đang chạy. Dùng đúng pnpm trong `packageManager` (10.17.1, cũng là bản CI dùng), cài bằng `corepack enable` (đi kèm Node). pnpm 11 cũng tự chuyển về bản này. `node_modules` cài bằng phiên bản pnpm khác sẽ làm pnpm đòi cài lại toàn bộ: chạy `pnpm install --config.confirmModulesPurge=false` một lần.

```powershell
Copy-Item .env.example .env
pnpm install
docker compose up -d --build
pnpm db:migrate
pnpm db:seed
```

Mở http://localhost:5173 hoặc Swagger tại http://localhost:3000/api/docs. Tài khoản demo (chỉ development): `admin@examai.local`, `lecturer@examai.local`, `student@examai.local`; mật khẩu `Demo123!`.

Các lệnh kiểm tra: `pnpm lint` (tsc + ESLint), `pnpm typecheck`, `pnpm test`, `pnpm build`.

### Kiểm thử cần database riêng

Integration, Playwright và đo tải chỉ chạy trên database có tên kết thúc bằng `_test` (script tự từ chối nếu không), không đụng dữ liệu ở cổng 5173.

```powershell
docker compose exec db psql -U examai -d postgres -c "create database examai_e2e_test"
$env:DATABASE_URL = 'postgresql://examai:examai@localhost:5432/examai_e2e_test?schema=public'
pnpm db:migrate; pnpm db:seed
pnpm test:integration
pnpm exec playwright install chromium   # hoặc đặt $env:PLAYWRIGHT_CHANNEL = 'chrome' để dùng Chrome đã cài
pnpm test:academic; pnpm test:e2e
```

Đo tải không cần k6: chạy một API riêng trên database test rồi `pnpm test:load:node` (`LOAD_STUDENTS`, `LOAD_DURATION_S`, `LOAD_SAVE_INTERVAL_MS`).

```powershell
$env:PORT = '3001'; pnpm --filter @examai/api dev          # cửa sổ 1, cùng DATABASE_URL ở trên
$env:API_ORIGIN = 'http://127.0.0.1:3001'; pnpm test:load:node   # cửa sổ 2
```

Ảnh chụp trong quá trình test được ghi vào `test-results/screenshots/`; ảnh tài liệu nằm trong `docs/screenshots/` (chỉ ở máy phát triển).

Sao lưu: `scripts/backup.ps1` tạo `backups/examai.dump` (kèm `.sha256`, đã kiểm bằng `pg_restore --list`) và `backups/examai.uploads.tar` (PDF gốc trong volume `examai_uploads`). Khôi phục thử vào database tạm, không bao giờ đè dữ liệu đang dùng: `scripts/restore-test.ps1 -BackupFile backups/examai.dump -SourceDatabase examai`. Script so số dòng với database gốc, kiểm bài làm/điểm/snapshot và dừng với exit khác 0 ở bất kỳ bước lỗi nào. Database đích phải có đuôi `_test`.

## Tài liệu bàn giao ban đầu
1. Đọc AGENTS.md.
2. Đọc docs/PRODUCT.md, docs/ARCHITECTURE.md, docs/DATABASE.md, docs/API.md (bản ở máy phát triển).
3. Thực hiện MILESTONES.md theo thứ tự và xác minh bằng docs/ACCEPTANCE.md.
4. Dữ liệu import nằm trong data/, chỉ có ở máy phát triển và không đưa lên repo (học liệu). Không coi dữ liệu này là GOLD đã duyệt; test cần nó sẽ tự bỏ qua khi thiếu.

## Phạm vi bàn giao
Ứng dụng chạy local bằng Docker Compose (API, worker, web, PostgreSQL). Báo cáo kiểm thử, nhật ký tiến độ và báo cáo kiểm toán chi tiết chỉ lưu ở máy phát triển (`docs/`).

## Production
Bản production chạy tại **https://examai.id.vn** từ 27/11/2026:
- Máy chủ: AWS EC2 t4g.small (ARM, 2 GB RAM, Ubuntu 24.04), `compose.prod.yaml` với Caddy cấp HTTPS Let's Encrypt.
- AI: Gemini qua endpoint tương thích OpenAI (`AI_MODEL=gemini-3.8-flash`); worker tự thử lại khi gặp 429/503.
- Sao lưu: restic lên Backblaze B2, chạy hằng ngày lúc 02:00 giờ Việt Nam.
- Bí mật chỉ nằm trên server trong `/etc/examai/` (không có trong repo).

Hướng dẫn dựng lại từ đầu và kế hoạch chi phí nằm ở `docs/DEPLOY_ORACLE_STEP_BY_STEP.md` và `docs/DEPLOY_LOW_COST_PLAN.md` (máy phát triển); script cài server ở `deploy/server-setup.sh`. Auto-deploy qua GitHub Actions đã bật (`DEPLOY_ENABLED=true`): mỗi lần push lên `main` qua CI và Security, workflow Deploy build image ARM/x86 lên GHCR rồi trên server sao lưu, migrate, khởi động bản mới, chạy smoke test đăng nhập, và tự quay về bản cũ nếu lỗi.

Các tài liệu dùng đường dẫn tương đối để có thể chuyển cả thư mục sang workspace khác. Khi bắt đầu, dùng thư mục này làm project root.
