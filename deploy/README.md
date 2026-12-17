# Vận hành production

## Từ VPS trắng đến pilot

Các bước dưới dành cho người vận hành thực hiện sau khi phê duyệt go-live. Nhiệm vụ này chưa deploy công khai.
Đọc báo cáo gia cố `docs/SECURITY_HARDENING_REPORT.md` (máy phát triển): mục BỊ CHẶN chưa được coi là đã nghiệm thu.

1. Cấp hai máy Linux độc lập cho staging/production, dung lượng dựa trên ngân hàng/tải dự kiến và chỗ dự phòng WAL.
   Tạo tài khoản vận hành SSH key, xác minh host key ngoài băng, cập nhật hệ điều hành; cài Docker Engine/Compose,
   restic, jq và công cụ backup từ nguồn chính thức đã duyệt. Quyền nhóm docker tương đương root, chỉ cấp người trực.
2. Firewall production chỉ mở SSH từ mạng quản trị, 80/443 cho người dùng. DB/API không publish cổng. DNS A/AAAA phải
   trỏ đúng host; kiểm cả IPv6. Chưa cấu hình Cloudflare thì giữ proxy trực tiếp; thêm proxy phải rà lại trust/IP.
3. Đặt source release được duyệt tại `/opt/examai`, thư mục `/etc/examai` và `/var/lib/examai` chỉ người vận hành ghi.
   Tạo `/etc/examai/runtime.env` từ `.env.production.example`, quyền 600; DOMAIN thật, POSTGRES_PASSWORD ngẫu nhiên
   base64url >=32 ký tự, AI_PROVIDER=disabled. Staging dùng POSTGRES_DB=examai_staging_test, production dùng examai.
   Không dùng volume/dev env hay chép mật khẩu vào git. Tên project luôn chỉ định bằng `-p`.
4. Trước khi mở truy cập công khai, chạy [quét bảo mật](../scripts/security-scan.ps1) và bộ kiểm thử
   [QA100](../playwright.qa100.config.ts) trên môi trường staging cục bộ. Kiểm tra TLS, cookie, IP và tải tệp lên.
   Thử sao lưu, khôi phục và diễn tập PITR. Lưu bằng chứng RTO/RPO. Chứng chỉ localhost nội bộ chưa xác minh TLS công khai.
5. Bootstrap lần đầu trên host chưa phục vụ thi: `docker compose -p examai-production --env-file /etc/examai/runtime.env
   -f compose.prod.yaml up -d --build --wait`; tools là profile riêng không chạy mặc định. Để tạo admin bằng image tools:
   dùng `docker compose -p examai-production --env-file /etc/examai/runtime.env -f compose.prod.yaml run --rm tools
   pnpm exec tsx scripts/bootstrap-technician.ts <email-admin>`. Không seed demo ở production. Mật khẩu in một lần ở terminal,
   lưu vào password manager, đăng nhập HTTPS và đổi ngay. Kiểm không có tài khoản demo trước admission.
6. Khởi tạo restic repo/khóa ngoài host; đặt `/etc/examai/backup.env` dạng shell export, quyền 600 và chạy backup lần đầu.
   Bật cron bên dưới và WAL tùy chọn theo [PITR](pitr/README.md); kiểm restore sang host/DB thử riêng. Backup uploads
   và dump không atomic: tạm ngừng xóa học liệu khi backup, kiểm checksum trước chuyển traffic.
7. Thiết lập [monitoring](monitoring/README.md) ở máy khác, webhook/email/người trực. Thử outage và cảnh báo TEST.
   Kiểm worker heartbeat, bài quá hạn và thất bại đăng nhập; dashboard chỉ loopback/SSH tunnel.
8. CI/CD: GitHub `staging` và `production` Environment chứa tên secret SSH_HOST, SSH_USER, SSH_PRIVATE_KEY,
   SSH_KNOWN_HOSTS. **Bật required reviewers cho production trong Settings → Environments**, giới hạn main và ngăn
   tự duyệt; YAML `environment` tự nó không thiết lập người duyệt. GHCR push dùng GITHUB_TOKEN, host được operator
   đăng nhập GHCR read-only ngoài pipeline. Không tạo secret/tài khoản trong nhiệm vụ này.
9. Host SSH phải có `/etc/examai/deploy.env` quyền 600, export SMOKE_ORIGIN=https://<domain>, SMOKE_EMAIL và
   SMOKE_PASSWORD_FILE (tệp mật khẩu riêng). Tài khoản smoke đã đổi mật khẩu, quyền tối thiểu; không dùng admin để
   smoke login. Pipeline gửi `remote-deploy.sh` qua SSH sau CI xanh, backup trước migrate; lưu tag trước ở
   `/var/lib/examai/<environment>-tag`. Lần đầu cần bootstrap và backup xong rồi mới bật deploy tự động.
   Migration phải tương thích ngược; pipeline rollback image không phục hồi DB tự động. Thử cố ý smoke sai trên
   staging để xác nhận quay lại SHA cũ và health phục hồi trước production.
10. Pilot: admin tạo lớp/học kỳ/lớp học phần/đăng ký → GV tạo câu → GV khác có quyền duyệt → tạo/công bố đề chốt
    ExamCandidate → thí sinh thi/tự lưu/nộp → worker chấm quá hạn → công bố kết quả. Dùng dữ liệu tổng hợp trước,
    kiểm API không lộ đáp án và kết quả trước giờ công bố. Chốt freeze theo runbook `docs/runbooks/dong-bang-truoc-thi.md` (máy phát triển).

Chỉ mở ca thật khi mọi cổng kỹ thuật đã đạt, TLS public được xác minh và người phụ trách chấp thuận pilot.
Thông tin còn cần: VPS/IP/DNS, quyền firewall/SSH/host key, GHCR pull, GitHub reviewers, backup ngoài host/khóa,
image PostgreSQL17 có pgBackRest đã duyệt nếu bật PITR, máy/kênh giám sát và người trực. Không đưa giá trị bí mật vào tài liệu.

Chưa deploy trong nhiệm vụ này. Trên host Linux đã có Docker Compose và restic, sao chép `.env.production.example`
thành `.env.production`, quyền `600`, điền DOMAIN và mật khẩu PostgreSQL ngẫu nhiên tối thiểu 32 ký tự base64url.
Không dùng mật khẩu chứa ký tự đặc biệt cần URL encoding vì Compose dựng DATABASE_URL từ cùng biến.
Không dùng các volume dev để chạy thử production. Cấu hình độc lập:

```bash
docker compose --env-file .env.production -f compose.prod.yaml config --quiet
docker compose --env-file .env.production -f compose.prod.yaml up -d --build
```

Chỉ Caddy mở 80/443. DNS phải trỏ về host để cấp TLS. Chuỗi proxy được cấu hình là Caddy → nginx → API,
TRUST_PROXY=2; Caddy không tin X-Forwarded-For do Internet gửi. Nếu thêm Cloudflare/proxy khác phải rà lại trust
và IP thật trước khi dùng. Không tự bật AI remote nếu chưa xác nhận quyền dữ liệu. API tự chặn cấu hình thiếu
Secure/HTTPS/trust/mật khẩu riêng; Swagger tắt. Migrate chạy một lần trước API; không seed demo production.
Bootstrap admin khi chuẩn bị dữ liệu bằng `pnpm exec tsx scripts/bootstrap-technician.ts email@domain`, với DATABASE_URL
đúng đích. Lệnh tạo mới, không đặt lại tài khoản đã có; mật khẩu chỉ in terminal một lần, không redirect vào log.
Admin mới phải đổi mật khẩu lần đầu; mọi API nghiệp vụ bị chặn đến khi đổi. Admin tạo/reset/import user cũng bật cờ;
đổi thành công thu hồi mọi phiên. Seed demo chỉ dùng development hoặc staging có ALLOW_DEMO_SEED=true.

Trỏ cả `www.<DOMAIN>` về máy chủ production để Caddy cấp TLS cho tên này. Sau khi kết nối HTTPS,
Caddy gửi HSTS và chuyển hướng 308 về `https://<DOMAIN>`, giữ nguyên đường dẫn và truy vấn.
Khi bản phát hành thay tệp cấu hình, `remote-deploy.sh` đối chiếu tệp trên host với tệp trong container,
kiểm tra cấu hình mới và tạo lại riêng container Caddy nếu nội dung khác nhau.

## Cron sao lưu mã hóa

Khởi tạo repo restic một lần bằng tài khoản vận hành; bí mật repo/S3 lưu ngoài mã nguồn trong tệp quyền 600
ví dụ `/etc/examai/backup.env`. Tệp này là cú pháp shell, chứa `export RESTIC_REPOSITORY=...`,
`export RESTIC_PASSWORD_FILE=/etc/examai/restic-password` và credential S3 nếu cần; không phải tệp Compose .env.
Giữ khóa restic trong trình quản lý mật khẩu riêng, nếu mất thì không giải mã được backup.
`.env.production` lưu riêng trong trình quản lý mật khẩu, không nằm trong dump hoặc tar uploads.

```cron
0 2 * * * /bin/bash -c 'set -a; . /etc/examai/backup.env; set +a; /bin/bash /opt/examai/deploy/backup.sh' >> /var/log/examai-backup.log 2>&1
```

Script dừng với exit khác 0 khi pg_dump/tar/restic/retention lỗi. Bản tạm quyền riêng được xóa khi thoát;
repo restic mã hóa giữ 7 ngày, 4 tuần, 12 tháng. Restic group theo tag để đường dẫn tạm thay đổi không
làm mỗi snapshot thành một nhóm giữ riêng. Theo dõi exit và cảnh báo nếu quá 26 giờ chưa có backup.
Dump và uploads không phải snapshot đồng thời: tránh tác vụ xóa học liệu trong lúc backup; muốn bảo đảm
nhất quán tuyệt đối cần cửa sổ bảo trì hoặc snapshot storage. Dump hàng ngày chưa đáp ứng RPO 15 phút.

## Thử khôi phục hằng tháng

Claude đã chạy backup/restic 0.18.0 và restore local trên staging (2026-11-26): 10.1 MiB/9s; checksum dump/uploads và số dòng 7 bảng khớp, RTO 21s. Bằng chứng `docs/security/CLAUDE_RUN_20261126.md`; không thay bằng chứng bằng log lỗi sandbox.

Git Bash trên Windows: đặt `MSYS_NO_PATHCONV=1` trước lệnh Docker có mount/path container; truyền `--env-file` bằng đường dẫn Windows như `C:/.../staging.env`. Git Bash không có `flock`: backup.sh yêu cầu khóa thật trên Linux, **không bỏ kiểm khóa trong production**. Để chạy drill Windows, dùng shim `flock` trong thư mục công cụ tạm ngoài repo chỉ cho một lần backup độc quyền có người vận hành, hoặc chạy toàn bộ script trong Linux; ghi rõ ngoại lệ này vào bằng chứng. Restic qua Docker shim phải dùng `restic/restic:0.18.0`, chuyển đường dẫn repo/temp về mount container đúng, không ghi password vào script/log.

Vòng 2: `powershell -NoProfile -File deploy/staging.ps1 -KeepRunning` giữ staging và tệp env temp ngoài repo để quét/backup/PITR tiếp. Script in **đường dẫn** env, không nội dung. Khi xong, dùng đúng `docker compose -p examai-staging --env-file <đường-dẫn-đã-in> -f compose.prod.yaml down -v` rồi xóa env đó. Không dùng project dev. Không có KeepRunning thì tự cleanup cả khi lỗi. Tùy chọn này chỉ cho local staging, không dùng để lưu credential lâu dài.

Trên máy cô lập, dùng repo/khóa từ nơi lưu riêng: `restic snapshots --tag examai-production`,
`restic check`, rồi `restic restore <snapshot-id> --target /srv/restore-check`.
Tìm thư mục chứa `SHA256SUMS`, chạy `sha256sum -c SHA256SUMS` ở đó.
Tạo database mới đuôi `_test` trong PostgreSQL cùng major version; dùng `pg_restore --exit-on-error --no-owner`
vào DB đó. Không ghi đè DB thật. Giải nén uploads vào volume/thư mục test riêng, không mount volume đang chạy.
Chạy kiểm đếm user/question/attempt, snapshot đáp án, điểm và kiểm tải tệp học liệu bằng instance test;
ghi ngày, snapshot, checksum, số dòng và kết quả vào báo cáo vận hành. Có thể tham khảo `scripts/restore-test.ps1`
về các truy vấn đối soát. Không coi là đã thử restore chỉ vì `pg_restore --list` thành công.

Chưa xác minh TLS, nginx runtime, cron/restic hoặc restore trên Linux trong lượt này; phải hoàn tất trên staging
trước go-live theo `docs/DEPLOY_SECURITY_PLAN.md`.
