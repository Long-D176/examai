# Báo cáo gia cố bảo mật — 2026-11-26

Đã triển khai S01–S10 theo thứ tự brief: S02 → S03 → S04 → S06 → S08 → S09 → S07 → S05 → S01 → S10. Báo cáo được cập nhật sau từng mục và hợp nhất khi bàn giao. Đây là hoàn tất phần mã local, chưa phải chứng nhận đủ điều kiện go-live.

## Hoàn tất vòng 2 — U01–U12 (Codex, 2026-11-26)

Đã thực hiện thay đổi U01–U12; còn kiểm chứng Docker/runner cần Claude chạy lại. Checklist bên cạnh là trạng thái hiện hành; các phần vòng1 bên dưới là lịch sử. Quyết định bắt buộc **SEC-001** áp dụng qua D125 thay D119: tác giả được tự duyệt đơn/bulk nếu có quyền/môn, audit từng câu trong cùng transaction ghi `diff.metadata.selfApproval`. Admin có filter true/false và nhãn “Tác giả tự duyệt”. HTTP security kiểm tự duyệt, người khác duyệt, Admin lọc và khách/GV bị chặn; integration giữ khóa dòng/version/chất lượng.

| Mục | Thay đổi vòng 2 |
|---|---|
| U01 | Helper đổi mật khẩu lần đầu qua HTTP và đăng nhập lại trong adminStory/E07/E05/S12. E05 phải tới guard roster thật, không được vô tình nhận403 do mật khẩu bắt buộc. Tài khoản DB trực tiếp mặc định false; first-password cố ý true; user chỉ kiểm quản trị không đăng nhập giữ cờ. Import commit ngoài môn khôi phục404, giữ assertion; notification guard nhận mọi `_test`. |
| U02–U03 | Runtime api/worker bỏ npm/corepack/yarn/pnpm + symlink; CMD/health/migrate dùng node, tools giữ build stage. Production chỉ Caddy đặt HSTS; smoke đếm đúng1 raw header. Không includeSubDomains khi chưa xác minh miền con. |
| U04 | Vitest4.1.12, Playwright1.55.1; overrides chính xác minimatch9.0.9→11.0.1, uuid8.3.2→11.1.1. Audit cả dev không advisory. Giữ assertion parser: nhánh kiểm timeout dùng1ms; PDF.js cũ nhận Uint8Array riêng thay Buffer nhỏ dùng pool để tránh đọc lố ArrayBuffer. |
| U05–U06 | Mọi action SHA từ GitHub API chính chủ, comment tag; workflow_run guard success/push/main/chính repo, checkout head_sha, packages chỉ build. minimumReleaseAge1440, pnpm10.17.1 giữ nguyên. trustPolicy/blockExoticSubdeps chưa hỗ trợ (10.21/10.26), D128 và suppression đúng hai rule có lý do. |
| U07–U08 | Host nginx cố định; SHA1 chia tập chỉ ID có usedforsecurity=False. TLS localhost có nosemgrep đúng rule/lý do. Gitleaks extends default, AND path+hash: manifest chỉ dòng SHA256, CSV đúng một Secret hash, không bỏ qua cả dòng CSV/repo. Mọi finding Claude đã phân loại trong FINDINGS.md. |
| U09 | Scanner stdout JSON UTF-8 không BOM, stderr riêng; script PS có BOM để PS5.1 đọc tiếng Việt. OSVv2 đúng cú pháp; pin tool theo bằng chứng. Staging xử lý stderr/exit, timeout45s negative probe, SIGKILL VM PID sau kiểm label staging, -KeepRunning giữ env ngoài repo. ZAP namespace Caddy+socat loopback tự dọn, baseline/full/API ba vai trò, schema bỏ auth mutations và hook API riêng. README ghi Git Bash/MSYS_NO_PATHCONV/env-file/flock. |
| U10–U11 | PITR override build Dockerfile Claude, giữ digest; volume archive mới nhận owner postgres từ image, README marker/restore/promote/cảnh báo failed_count tăng. Netdata v2.13.0 + socket ro để lấy tên container; ghi quyền Docker API vẫn tương đương root dù ro, chỉ loopback/SSH tunnel. |
| U12 | T06–T13 đối chiếu `security/CLAUDE_RUN_20261126.md`; T10 ĐẠT do Claude (RTO21s/7 bảng/checksum), backup code không đổi. PITR cũ RTO9s ghi nhận nhưng override mới cần kiểm. Actionlint cũ0 lỗi không thay YAML mới. SSH/rollback thật, cảnh báo ngoài host và TLSpublic CHỜ HẠ TẦNG. D125–D131, STATUS và checklist đã cập nhật. |

Cổng cuối thật: `output/security-completion-r2/final-*.log`, `final-gates.json`:

| Lệnh | Kết quả |
|---|---|
| `pnpm.cmd lint` | exit0, 0 lỗi/15 warning cũ demo-exam-flow |
| `pnpm.cmd typecheck` | exit0 |
| `pnpm.cmd -r test` | exit0; API280/worker149/web71 |
| `pnpm.cmd build` | exit0 |
| `pnpm.cmd test:integration` (`examai_ci_test`) | exit0; API60/worker18 |
| `pnpm.cmd test:security` (`examai_ci_test`) | exit0;14/14 |
| `pnpm.cmd audit --audit-level high` (cả dev) | exit0; No known vulnerabilities found |

Frozen install exit0; PS AST4/4, Bash-n4/4, Node-check và Compose production+PITR+monitoring config exit0 (warning sandbox không đọc Docker user config). YAML parse được nhưng Prettier còn warning style, không coi là actionlint sạch. Schema transformer thử input Claude còn107 path sau bỏ auth; không phải API scan mới. Registry xác nhận tool tag200 và metadata action SHA được lưu, không thay kiểm runtime.

Chrome/DB test: affected QA A07/E05/E06/E07(2)/S12 **6/6**, academic acceptance + notifications **3/3**, exit 0 (`qa-browser.log`, `academic-browser.log`). Server API/web riêng đã dừng; không còn listener ở 3001/5174/3007/5180 theo kiểm tra sau lượt.

`powershell -NoProfile -File scripts/security-scan.ps1` và Docker actionlint mới bị sandbox từ chối pipe, log `scanner-attempt.log`/`actionlint-attempt.log`. **CẦN CLAUDE CHẠY LẠI U01,U02,U03,U05,U07,U08,U09,U10,U11**: runner QA100+ma trận; build/runtime-tools/Trivy/hadolint/OSV/gitleaks/Semgrep; staging/HSTS/restart; ZAP/testssl; PITR override; Netdata tên container; actionlint YAML mới. Lệnh ở checklist/`deploy/SECURITY_VERIFY.md`. Không tuyên bố QA100100 hoặc quét sạch khi chưa chạy.

Không commit/push, DBthật/stackdev, sửa input/migration cũ hay AI thật. Bằng chứng Claude giữ nguyên; browser test dùng server/DBtest riêng và dừng sau kiểm. Các phần dưới là lịch sử vòng1.

Không commit, không restart/stop/build/up Docker, không truy cập DB `examai`, không gửi học liệu ra ngoài, không gọi AI thật. Integration chỉ dùng `examai_ci_test`. Bốn tệp brief/kế hoạch/runner chưa tracked có sẵn được giữ nguyên. Không sửa `data/mcq_unified.*`, schema hoặc migration; không thêm dependency.

## S02 — Kiểm cấu hình khởi động

- Tệp: `apps/api/src/shared/production-config.ts`, `production-config.spec.ts`, `apps/api/src/main.ts`.
- Trước NestFactory, production dừng khi COOKIE_SECURE khác true, APP_ORIGIN thiếu/không HTTPS, URL DB thiếu/sai/mật khẩu trống hoặc `examai` (kể cả URL encoded), TRUST_PROXY trống. Lỗi không in URL hay mật khẩu.
- Kiểm thử: 8 test cấu hình/Swagger đã đạt trong unit. Development không bị áp các điều kiện production.
- Chưa kiểm khởi động image production thực vì brief chỉ cho phép Compose config.

## S03 — Swagger

- Tệp: `main.ts`, `production-config.ts` và spec S02.
- Chỉ tạo document/setup Swagger khi không production, hoặc SWAGGER_ENABLED=true. Production mặc định không đăng ký `/api/docs`.
- Điều kiện bật/tắt có test; Compose production đặt false. Chưa kiểm HTTP 404 trên container production.

## S04 — Cookie và thu hồi phiên

- Tệp: `shared/cookies.ts`, `cookies.spec.ts`, `auth.guard.ts`, `csrf.guard.ts`, `throttle-trackers.ts`, `modules/auth/auth.controller.ts`, `main.ts`; web `api.ts`, `api.spec.ts`.
- COOKIE_SECURE=true sử dụng `__Host-examai_session` và `__Host-examai_csrf`; Secure, path /, không Domain. Development giữ tên cũ. ClearCookie cùng policy, guard/throttle/Swagger/logout dùng chung tên. Web ưu tiên cookie Host khi còn cookie dev cũ và đọc lại sau refresh.
- Đã rà `AuthService.changePassword`, `UsersController.resetPassword`, `UsersController.update`: thay mật khẩu/khóa user thu hồi mọi session chưa revoked trong transaction. Không cần sửa logic này; test đổi mật khẩu có sẵn tiếp tục đạt.
- Test cookie mới: login/logout policy cho cả hai chế độ, không Domain, CSRF production từ chối tên dev; web kiểm CSRF Host sau refresh khi cùng tồn tại cookie dev.
- Chưa kiểm cookie qua TLS thật, chưa chạy lại toàn bộ QA100/ma trận quyền trên staging.

## S06 — Seed và bootstrap admin

- Tệp: `prisma/seed.ts`, `scripts/bootstrap-admin.ts`, `deploy/README.md`.
- Seed từ chối production trước khi tạo PrismaClient, trừ ALLOW_DEMO_SEED=true. Chạy thử từ chối production đã trả lỗi đúng; wrapper kiểm tra nhận exit khác 0, không mở kết nối DB.
- Bootstrap dùng email positional, chuẩn hóa/kiểm định dạng, `create` đúng một ADMIN, không ghi đè tài khoản trùng; mật khẩu crypto 192 bit hash argon2, chỉ in một lần trực tiếp ra terminal sau khi tạo thành công. Lỗi không in dữ liệu DB/bí mật. Không chạy bootstrap thật.
- Schema chưa có cờ buộc đổi mật khẩu lần đầu; không thêm migration lớn. Admin dùng endpoint reset-password kèm xác minh mật khẩu admin hiện tại; luồng buộc đổi lần đầu vẫn chưa có.

## S08 — Formula injection

- Tệp: `shared/documents/write.ts`, `documents/formula.spec.ts`; tham chiếu web `csv.ts`, `csv.spec.ts` có sẵn.
- Mọi export CSV/XLSX API tập trung ở write.ts. `spreadsheetCell` thêm dấu nháy đơn trước ô chữ bắt đầu =, +, -, @, tab, CR. XLSX quét mọi cell trước serialize, gồm tiêu đề/subtitle/metadata và dữ liệu; giữ nguyên số thật. CSV web đã bảo vệ đầy đủ, không cần sửa.
- 8 test mới kiểm sáu tiền tố, số âm thật và đọc lại XLSX để kiểm title/header/body/metadata, kiểu số. Ba test CSV web tiếp tục đạt.
- Phát hiện và sửa thêm lỗi cũ CSV API biến số âm thật thành chuỗi có dấu nháy; không nới assertion.

## S09 — Kiểm bảo mật tự động

- Tệp: `shared/security-routes.spec.ts`, web `security-xss.spec.ts`, `.github/workflows/ci.yml`.
- Quét đệ quy metadata controller từ AppModule, mọi POST/PUT/PATCH/DELETE phải có AuthGuard + CsrfGuard ở lớp hoặc method. Ngoại lệ duy nhất `auth/login` vì chưa có phiên CSRF. Có kiểm số route >50 để tránh test vô tình rỗng; không phát hiện route cần thêm guard.
- Sáu payload XSS kiểm cả `sanitizeRichHtml` API và `sanitizeRich` web; không còn tag/thuộc tính/URL nguy hiểm. Test web bundle đúng module hiện hành bằng Vite rồi chạy DOMPurify trong DOM Chrome thật, không mock sanitizer và không mở HTTP server/DB. CI chuyển bước cài Chromium lên trước pnpm test. Windows mặc định Chrome; có thể đặt PLAYWRIGHT_CHANNEL.
- Tham chiếu chống rò đáp án: `tests/qa100/s-room.spec.ts`, ca “S07 quét JSON toàn luồng thí sinh không rò đáp án lời giải context seed” kiểm cả khóa lẫn private marker; không nhân đôi test. Chưa chạy lại ca Playwright QA100 này trong lượt hardening; không tuyên bố nó mới đạt lại.
- Đã thử phương án jsdom dev nhưng registry bị EACCES; dừng lệnh, không thay manifest/lockfile. Phương án cuối dùng công cụ sẵn có. Lượt đầu test web chạy ở Node không có DOM thất bại; bản cuối chạy DOM thật đã đạt.

## S07 — Parser file người dùng

- Tệp: `shared/documents/parse-safety.ts`, `parse-safety.spec.ts`, `documents/read.ts`, `modules/imports/docx-questions.ts`, `modules/knowledge/knowledge.controller.ts`, `assets/parser-worker.mjs`.
- Production/test kiểm central directory trước mammoth/exceljs: mặc định tổng 50 MiB (MAX_UNCOMPRESSED_BYTES), tỷ lệ 100:1, 10.000 entry; từ chối ZIP hỏng/ZIP64/mã hóa/multi-disk. Worker kiểm local header và kích thước giải nén thực bằng zlib maxOutputLength, tránh directory khai thiếu để vượt kiểm tra.
- PDF/DOCX/XLSX chạy worker có thể terminate, không khóa event loop API thi. Production/test: PARSE_TIMEOUT_MS mặc định 30 giây, heap JS 192 MiB, tối đa hai parser đồng thời (vượt trả 429); lỗi/timeout trả thông báo tiếng Việt. Thư mục tạm riêng, dọn sau terminate. Đây không phải sandbox OS và giới hạn heap không phải giới hạn RSS tuyệt đối; image còn có mem_limit.
- XLSX production/test dùng streaming reader, dừng tại MAX_IMPORT_ROWS (mặc định 5.000 dòng dữ liệu + một header) hoặc row index quá giới hạn, tổng qua các sheet. Nạp metadata/shared strings/styles trước vì thứ tự ZIP tùy ý gây lỗi ExcelJS 4.4.0. Sử dụng các hàm nội bộ `_parseWorkbook/_parseRels/_parseSharedStrings/_parseStyles` của phiên bản đang khóa; cần chạy lại test khi nâng ExcelJS. Development giữ XLSX reader cũ và không thêm các giới hạn production; vẫn được chạy trong worker.
- Bộ test ZIP bomb nhỏ tự tạo, tổng byte/entry, ZIP cắt, directory khai thiếu, timeout/PDF hỏng, XLSX thật và số dòng; không commit fixture lớn. Giữ 29 test DOCX cũ. Test hai slot và thu hồi slot sau timeout đã đạt ở lượt kiểm cuối.
- Knowledge không nuốt lỗi giới hạn/timeout thành NEEDS_OCR nữa. API image hiện copy toàn bộ assets nên mang theo parser worker; không thêm bước download runtime.

### Đánh giá pdf-parse 1.1.1

Mã cục bộ `lib/pdf-parse.js` mặc định dùng PDF.js `v1.10.100` và không truyền tùy chọn isEvalSupported vào getDocument. Đây là engine rất cũ; không suy ra an toàn chỉ từ audit dependency. [Advisory chính thức Mozilla](https://github.com/mozilla/pdf.js/security/advisories/GHSA-wgrm-67xf-hhpq) mô tả CVE-2024-4367 liên quan eval, bản vá 4.2.67 và workaround tắt isEvalSupported. Nhánh thư viện hiện tại đã có [API pdf-parse mới](https://www.npmjs.com/package/pdf-parse) khác API 1.x; không thể kết luận cả gói hiện hành không được bảo trì chỉ vì đang khóa 1.1.1.

Giữ 1.1.1 trong nhiệm vụ để tránh hồi quy vị trí trang/chunk/cách ghép dòng. Worker đặt `pdfjs.isEvalSupported=false` trên đúng engine trước khi gọi pdf-parse; đây là giảm bề mặt eval, không thay thế nâng thư viện và chưa phải bằng chứng miễn nhiễm mọi CVE. Đề nghị nhiệm vụ riêng đánh giá pdf-parse mới/unpdf/pdfjs-dist còn hỗ trợ: corpus PDF tiếng Việt, bảng/cột/trang, OCR-empty, malformed PDF và tải song song, rồi mới chuyển. Không có kiểm thử khai thác CVE thực trong lượt này.

## S05 — nginx và CSP

- Tệp: `apps/web/nginx.conf`, `deploy/nginx.prod.conf`, `apps/web/index.html`, `apps/web/public/theme-init.js`; script kiểm `scripts/security-csp-smoke.ts`.
- server_tokens off, client_max_body_size 12m (API production 10 MiB), proxy_read_timeout 180s; nosniff/referrer/frame/permissions/CSP headers always. HSTS đặt ở Caddy. Assets hash cache 1 năm, SPA/theme no-cache.
- Font @fontsource được bundle local; script-src self, không unsafe-inline script; script theme chuyển thành tệp cùng origin. Style unsafe-inline giữ cho style động React/Tiptap; ảnh self/data/blob; connect/font self, object none, frame-ancestors none. Proctoring không sử dụng camera/mic/geo nên tắt các quyền đó.
- Dev nginx tiếp tục ghi đè XFF bằng remote_addr để tránh giả IP trực tiếp; production file riêng giữ chuỗi Caddy→nginx→API, mount qua compose.prod.yaml. Không dùng IP/hop của Cloudflare nếu chưa cấu hình trust riêng.
- Smoke trên bundle thật với chính CSP đọc từ file production: Login/Admin accounts/Lecturer composer/Student exams × light/dark × 1280/390 = 16 ảnh, không lỗi JS hoặc CSP. API giả có nhãn, không DB. Artifact `output/security-hardening/csp-smoke.json`, `csp-*.png`; đã xem ảnh giảng viên desktop tối, sinh viên mobile sáng.
- Chưa chạy nginx runtime, upload 12m thực qua proxy, TLS/HSTS thực hoặc tương tác đầy đủ mọi màn hình/phòng thi dưới CSP. Không coi smoke API giả là walkthrough nghiệp vụ.

## S01 — Compose production

- Tệp: `compose.prod.yaml`, `deploy/Caddyfile`, `deploy/nginx.prod.conf`, `.env.production.example`, `compose.yaml`, `apps/api/Dockerfile`.
- Compose độc lập, project/volumes riêng tránh dữ liệu dev. DB/API/worker/web không publish cổng; chỉ Caddy chính thức mở 80/443. Resource limits, json-file max-size 20m/max-file 5, restart unless-stopped cho service dài hạn.
- Ngoại lệ migrate `restart: no` vì job một lần; API chờ service_completed_successfully. RUN_MIGRATIONS=false tắt migrate trong API, mặc định image vẫn migrate trước node như dev cũ.
- Mật khẩu PostgreSQL bắt buộc qua biến; dùng chuỗi ngẫu nhiên base64url tối thiểu 32 ký tự để dựng DATABASE_URL từ cùng giá trị mà không hỏng URL. DOMAIN bắt buộc, APP_ORIGIN HTTPS, cookie Secure, Swagger false, TRUST_PROXY=2 cho Caddy và nginx. AI disabled mặc định, không dùng mock giả là model thật.
- Compose dev thêm restart và bind DB/API vào 127.0.0.1. Các service/dependency khác được giữ.
- Đã chạy cả `docker compose -f compose.prod.yaml config --quiet` với biến giả và `docker compose config --quiet`: exit 0. Docker cảnh báo không đọc được `%USERPROFILE%/.docker/config.json` do sandbox; không ảnh hưởng config. Không chạy up/build/restart container, không kiểm cấp TLS hoặc migrate job production thực.

## S10 — Backup

- Tệp: `scripts/backup-offsite.ps1`, `deploy/backup.sh`, `deploy/README.md`.
- Bỏ sao chép .env dạng rõ. Script Linux pg_dump -Fc qua Compose, kiểm pg_restore --list, tar uploads qua API, checksum, restic backup mã hóa + forget/prune giữ 7 ngày/4 tuần/12 tháng. Group theo tag để đường dẫn tạm ngẫu nhiên không tạo nhóm retention riêng. set -Eeuo pipefail, umask 077, flock, dọn thư mục mktemp khi thoát.
- README có cron, quản lý secret ngoài repo, hướng dẫn thử khôi phục DB `_test`/uploads riêng, đối soát và lưu bằng chứng. Không tuyên bố pg_restore --list là restore thành công. Ghi rõ dump/uploads không phải snapshot đồng thời và daily dump chưa đạt RPO 15 phút.
- `C:/Program Files/Git/bin/bash.exe -n deploy/backup.sh`: đạt. PowerShell Parser.ParseFile cho backup-offsite.ps1: không lỗi cú pháp. Không chạy backup/restic/retention/restore thật; chưa có repo/credential, không mở rộng sang hành động vận hành ngoài brief.

## Lệnh và bằng chứng tổng hợp

Log mới nằm trong `output/security-hardening/`, không chứa secret thật. Dùng pnpm.cmd trên Windows (pnpm 10.17.1, Node 22).

| Lệnh | Kết quả |
| --- | --- |
| pnpm.cmd lint | Đạt exit 0, 0 lỗi; 15 warning any có sẵn trong scripts/demo-exam-flow.ts |
| pnpm.cmd typecheck | Đạt, exit 0 |
| pnpm.cmd -r test | Đạt exit 0: API 268/268, worker 149/149, web 71/71 (lượt cuối sau test slot parser) |
| DATABASE_URL=…/examai_ci_test; pnpm.cmd test:integration | Đạt API 56/56, worker 17/17, exit 0 |
| pnpm.cmd build | Đạt exit 0 ở lượt cuối; Vite cảnh báo bundle >500 kB, không phải lỗi |
| pnpm.cmd exec tsx scripts/security-csp-smoke.ts | Đạt 4 màn hình, 16 ảnh, 0 lỗi JS/CSP; API giả |
| docker compose -f compose.prod.yaml config --quiet (DOMAIN=exam.invalid, password giả) | Đạt exit 0 |
| docker compose config --quiet | Đạt exit 0 |
| NODE_ENV=production ALLOW_DEMO_SEED=false; pnpm.cmd exec tsx prisma/seed.ts | Từ chối như thiết kế trước PrismaClient; exit khác 0 được wrapper xác nhận |
| bash.exe -n deploy/backup.sh; PowerShell ParseFile | Đạt cú pháp |

Các lượt không đạt trong quá trình sửa: thiếu khai báo browser globals ở theme-init.js (đã sửa); CSV số âm bị thêm dấu nháy (đã sửa sản phẩm); XSS web không có DOM (đổi sang Chrome thật); thử Vite HTTP server dùng cổng 5173 bị EACCES (bỏ server, bundle in-memory); thứ tự ZIP ExcelJS làm sai shared strings (đã sửa và test thật); smoke đợi h1 visible nhưng Admin cố ý ẩn h1 (đổi sang attached, giữ screenshot). Không bỏ ca test hay nới kiểm quyền/điểm để lấy pass.

## Phần chưa xác minh trước go-live

Chưa deploy, chạy TLS/nginx thực, cookie HTTPS end-to-end, full QA100/E2E, pentest/ZAP/nmap/testssl, scan toàn lịch sử git/image, kiểm backup + restore Linux/restic. Chưa nâng pdf-parse, chưa có cờ bắt buộc đổi mật khẩu admin, chưa phân tán throttler cho nhiều API replica. Các mục này thuộc cổng staging/vận hành trong DEPLOY_SECURITY_PLAN; không đánh dấu cổng go-live đã đạt.

## Claude xác minh lại (2026-11-26)

Codex hoàn tất S01–S10 trong một lượt (không hết quota). Claude rà diff và chạy lại:

| Kiểm tra | Kết quả |
|---|---|
| `pnpm lint` | 0 lỗi (15 cảnh báo có sẵn) |
| `pnpm typecheck`, `pnpm build` | Đạt |
| `pnpm -r test` | API 40 tệp, worker 8, web 12 — đạt |
| `pnpm test:integration` (`examai_ci_test`) | API 11 tệp, worker 2 — đạt |
| `pnpm test:e2e` | 23/24; `anti-cheat.spec.ts:75` lệch bộ đếm khi chạy cả bộ, chạy riêng `--repeat-each 3` đạt 12/12 → chập chờn thời gian, không do hardening |
| Playwright nhập câu hỏi (`question-import`) | 3/3 (parser chạy trong worker thread) |
| Image web mới chạy thử cổng 5174 (không đụng 5173) | Đủ header CSP/nosniff/X-Frame-Options/Permissions-Policy, ẩn version nginx; đăng nhập + trang admin không lỗi CSP; không có tài nguyên ngoài trong `apps/web/src` |
| Upload 5 MB qua nginx | nginx cũ (5173) trả **413** — lỗi thật, mọi file > 1 MB bị chặn; nginx mới trả 401 (tới được API) |

Ghi chú khi rà: `AI_PROVIDER=disabled` trong `compose.prod.yaml` không phải giá trị riêng — worker báo job `UNKNOWN_PROVIDER`, giao diện vẫn yêu cầu tài liệu; an toàn (không gọi ra ngoài) nhưng thông báo chưa thân thiện. Giới hạn parser (zip/timeout/heap) chỉ bật khi `NODE_ENV=production|test`; dev Compose hiện vẫn `development`.
Vẫn còn nguyên các mục "chưa xác minh trước go-live" ở trên.

## Hoàn tất — lượt 2026-11-26

Theo `CODEX_TASK_SECURITY_COMPLETION.md`; trạng thái chi tiết và lệnh chạy tiếp ở SECURITY_COMPLETION_CHECKLIST.md (chỉ lưu ở máy).
**T01–T05 và T14 ĐẠT; T06–T13 BỊ CHẶN (sandbox)**. Docker named pipe bị từ chối, không thể suy ra quét sạch hay staging/PITR/restore hoạt động.

Thay đổi đã kiểm chứng:

- E2E anti-cheat chờ DB ghi leaveCount và badge từng lần; 3 lượt liên tiếp `pnpm test:e2e` **28/28**, không retry/nới assertion. Hai server `_test` quản lý riêng tránh teardown Windows treo. Đã dừng các server này.
- AI_PROVIDER=disabled chính thức: config/409 AI_DISABLED, worker fail cả mock job tồn, UI khóa sinh câu. Unit API + HTTP + integration worker đạt, không gọi model.
- Migration mới mustChangePassword, bật khi bootstrap/admin tạo/reset/import; guard chặn nghiệp vụ, form bắt buộc cả ADMIN, đổi thành công gỡ cờ/revoke mọi phiên. Playwright tài khoản ADMIN mới đạt 1/1. Chỉ migrate `examai_ci_test`.
- Production parser dùng unpdf **2.2.2**, giữ sandbox worker/timeout/heap, tắt eval và giới hạn ảnh; pdf-parse **chỉ dev** để so sánh. Hai ca PDF tổng hợp kiểm tiếng Việt/bảng/nhiều trang/rỗng/hỏng đạt. Parser nạp module theo định dạng để tránh tải PDF engine khi đọc Office.
- Bộ `tests/security/` HTTP thật **13/13**, CI có `test:security`. Chặn tự duyệt đơn/bulk, snapshot sai 400, quyền môn 403; IDOR riêng vẫn 404. Kiểm 5 submit chỉ một kết quả/notification, điểm đúng và replay không thay đổi; xem/công bố điểm ngoài quyền bị chặn. Findings SEC-001–004 và sửa gốc ở [FINDINGS.md](security/FINDINGS.md).
- Vá advisory High mới của Effect bằng override **3.22.1**. API/worker/web Dockerfile ghim digest Node/nginx lấy từ registry chính thức. Build image/Trivy chưa chạy được.
- Metrics chỉ ADMIN, khách/GV bị chặn trong HTTP test. CLI revoke-all-sessions có 2 test, không chạy thu hồi thật. 9 runbook và hướng dẫn từ VPS trắng đến pilot đã viết; dẫn từ OPERATIONS. Quyết định D118–D124.

Phần chuẩn bị còn chờ kiểm runtime: scanner scripts/CI, compose production đổi cổng/DB/origin và Caddy internal khi localhost, staging wrapper có cleanup, ZAP authenticated hook ba vai trò, restic restore DB/volume mới và RTO, override WAL/pgBackRest + drill PITR, Netdata/Kuma, GHCR/SSH deploy/rollback. Script Bash/PowerShell/Node và YAML parse đạt; **actionlint bị chặn**, chưa push/tạo secrets/deploy.

Cổng cuối lượt đều **exit 0**: lint (15 warning cũ), typecheck, unit API **280**/worker **149**/web **71**, build,
integration API **59**/worker **18** trên `examai_ci_test`, audit production **0 High/Critical, 1 Moderate**.
Log và kết quả máy đọc: `output/security-completion/final-*.log`, `final-gates.json`; kiểm bảo mật cuối `t05-security-final.log` 13/13.

Các lần unit trước thất bại vì assertion 404 cũ sau đổi quyền môn thành 403 và hai worker XLSX cold-start chung một test vượt 5s;
đã cập nhật assertion theo hợp đồng quyền và tách hai ca đọc đúng/vượt dòng độc lập, giữ nguyên mọi assertion/timeout. Giới hạn 2 file unit API song song, không tăng retries.
QA100 runner dừng ở preflight Docker: không nhận lại 100/100 của lượt cũ; còn phải chuyển các fixture tự duyệt cũ sang hai người và chạy lại toàn runner.
Không tác động stack dev/DB thật, không sửa input tham chiếu, không commit. Cache metadata npm chưa xóa được do bộ duyệt tự động chặn thao tác xóa (`blocked by policy`); không đưa cache vào source commit.
