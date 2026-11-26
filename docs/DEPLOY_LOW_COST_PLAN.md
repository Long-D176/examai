# Kế hoạch deploy ExamAI chi phí thấp nhất

Ngày lập: 2026-11-26, sau commit `422fa7a`. Kế hoạch này nối tiếp `docs/DEPLOY_SECURITY_PLAN.md` và `deploy/README.md`.

> Giá trong tài liệu là giá tham khảo, có thể đã thay đổi. Hãy kiểm tra lại trên trang của nhà cung cấp trước khi đăng ký.
> Mọi bước mua dịch vụ, tạo tài khoản và nhập thẻ do **bạn** tự làm. Claude/Codex chỉ hướng dẫn, viết script và kiểm tra.

## 0. Tổng quan chi phí

| Hạng mục | Phương án A, 0 đồng (khuyên dùng để bắt đầu) | Phương án B, ổn định trả phí thấp |
|---|---|---|
| Máy chủ | Oracle Cloud Always Free: VM Ampere ARM, 4 OCPU / 24 GB RAM, vùng Singapore hoặc Tokyo | Hetzner CX22: 2 vCPU / 4 GB, x86, khoảng €4–5/tháng, đã gồm IPv4 |
| Tên miền | `.id.vn` miễn phí nếu bạn thuộc diện chương trình của VNNIC (18–23 tuổi); nếu không thì dùng subdomain DuckDNS miễn phí | `.com` qua Cloudflare Registrar, khoảng $10/năm theo giá gốc |
| Backup off-site | Backblaze B2: 10 GB miễn phí (dump hiện tại khoảng 1,2 MB) | Như A |
| WAL cho PITR | Bucket B2 thứ hai, nằm trong 10 GB miễn phí | Như A |
| Giám sát ngoài | UptimeRobot Free (kiểm tra mỗi 5 phút) và Healthchecks.io Free (nhịp backup) | Như A |
| Kênh cảnh báo | Email và bot Telegram, miễn phí | Như A |
| CI/CD và image | Repo GitHub private: Actions miễn phí 2.000 phút/tháng, GHCR miễn phí 500 MB | Như A |
| AI | Gemini API gói free (Google AI Studio), xem mục 2.6 | Gemini gói trả phí theo token nếu học liệu không được dùng để huấn luyện |
| **Tổng** | **0 đồng/tháng** | **khoảng €5/tháng và $10/năm** |

**Những điểm cần cân nhắc ở phương án A:**
- Oracle có thể thu hồi VM Always Free nếu VM gần như không dùng (CPU dưới 20% trong 7 ngày). Để tránh, nâng tài khoản lên **Pay As You Go**: dùng trong hạn mức miễn phí vẫn là 0 đồng, nhưng phải gắn thẻ.
- VM thường xuyên hết chỗ ở vùng phổ biến ("Out of capacity"), nên có khi phải thử tạo lại nhiều lần.
- Máy là ARM (arm64), trong khi image hiện chỉ được build cho amd64. Cần sửa workflow theo mục 3.3.

Nếu Oracle không tạo được VM sau vài ngày, chuyển sang phương án B. Mọi bước khác giữ nguyên.

Về độ trễ khi truy cập từ Việt Nam: vùng Singapore khoảng 30–50 ms, Hetzner ở Đức khoảng 200–300 ms. Với web thi trắc nghiệm, cả hai mức đều dùng được. Hetzner cũng có vùng Singapore nhưng giá cao hơn.

## 1. Đã xong (bước 1)

- Commit `422fa7a` gồm toàn bộ đợt bảo mật. Trước khi commit, gitleaks quét phần staged: 0 rò rỉ. Lint và typecheck đều đạt.
- Bằng chứng quét lớn (`output/security-*`, `output/npm-cache`) được đưa vào `.gitignore` và chỉ giữ ở máy local.
- **Chưa push**, vì repo chưa có remote. Việc tạo repo GitHub thuộc mục 2.1.

## 2. Tạo tài khoản và dịch vụ (bạn tự làm, khoảng 1–2 giờ)

### 2.1 GitHub, 0 đồng
1. Tạo repo **private**, ví dụ `examai`. Không tick README hay .gitignore.
2. Bật 2FA cho tài khoản GitHub.
3. Push code lên. Chạy từ thư mục dự án:
   ```powershell
   git remote add origin https://github.com/<user>/examai.git
   ```
   ```powershell
   git push -u origin main
   ```
4. Sau khi push, vào tab Actions và kiểm tra `ci.yml` cùng `security.yml` đều xanh.

### 2.2 Máy chủ
**Phương án A, Oracle Cloud:**
1. Đăng ký Oracle Cloud Free Tier và chọn *home region* là Singapore hoặc Tokyo. Region này không đổi được sau khi chọn.
2. Nâng lên Pay As You Go nếu muốn tránh bị thu hồi VM. Sau đó đặt Budget alert ở mức $1 để được báo nếu lỡ dùng vượt hạn mức miễn phí.
3. Tạo instance:
   - Shape `VM.Standard.A1.Flex`, 2–4 OCPU, 12–24 GB RAM.
   - Image Ubuntu 24.04 (aarch64).
   - Boot volume 50–100 GB (gói miễn phí có 200 GB).
   - Dán SSH public key của bạn.
4. Trong VCN Security List, chỉ mở inbound TCP 22, 80, 443.

**Phương án B, Hetzner:**
1. Đăng ký Hetzner Cloud, tạo server CX22 Ubuntu 24.04 và gắn SSH key.
2. Tạo Hetzner Firewall chỉ mở 22, 80, 443.

### 2.3 Tên miền
- **`.id.vn`:** đăng ký qua một nhà đăng ký được VNNIC ủy quyền, theo chương trình tên miền miễn phí cho người 18–23 tuổi. Chương trình cần định danh bằng CCCD và có thời hạn, nên hãy kiểm tra điều kiện hiện hành.
- **DuckDNS:** đăng nhập, tạo `tenban.duckdns.org` rồi trỏ về IP VM. Caddy lấy chứng chỉ Let's Encrypt bình thường cho subdomain này.
- **`.com`:** mua qua Cloudflare Registrar. Ở DNS, tạo bản ghi `A` trỏ về IP VM, để **DNS only** (mây xám). Hiện tại `TRUST_PROXY=2` chưa tính thêm proxy của Cloudflare.

### 2.4 Backblaze B2, 0 đồng
1. Đăng ký B2. Gói 10 GB miễn phí không cần thẻ.
2. Tạo 2 bucket **private**: `examai-restic-<ngẫu nhiên>` và `examai-wal-<ngẫu nhiên>`. Bật Object Lock nếu được, để chống ransomware xóa backup.
3. Tạo **Application Key giới hạn theo từng bucket**: một key cho restic, một key cho pgBackRest. Không dùng master key.
4. Lưu key vào trình quản lý mật khẩu. Không dán key vào chat hay commit vào git.

### 2.5 Giám sát và cảnh báo, 0 đồng
- **UptimeRobot:** tạo monitor HTTPS cho `https://<domain>/api/health` (hoặc đường health thực tế trong `deploy/README.md`) và monitor cho chứng chỉ SSL. Cảnh báo gửi qua email hoặc Telegram.
- **Healthchecks.io:** tạo 2 check, `backup-daily` (chu kỳ 1 ngày, gia hạn 2 giờ) và `restore-drill` (chu kỳ 31 ngày). Backup gửi ping khi chạy xong; nếu không có ping, dịch vụ sẽ báo.
- **Telegram:** tạo bot qua @BotFather và gắn vào UptimeRobot và Healthchecks.

### 2.6 Gemini API (D130)
1. Vào Google AI Studio bằng tài khoản Google của bạn, chọn *Get API key*, tạo key trong một Google Cloud project riêng cho ExamAI.
2. Trong Google Cloud Console → *Credentials*, giới hạn key chỉ cho **Generative Language API**. Nếu VM có IP tĩnh, giới hạn thêm theo IP server.
3. **Chọn gói:**
   - **Free:** 0 đồng, nhưng giới hạn số request mỗi phút và mỗi ngày, và Google **có thể dùng nội dung gửi lên để cải tiến sản phẩm**, kể cả cho người đánh giá đọc. Chỉ dùng nếu học liệu được phép chia sẻ như vậy.
   - **Trả phí:** bật billing cho project. Nội dung không bị dùng để huấn luyện. Với Flash, chi phí sinh vài trăm câu mỗi tháng thường chỉ vài nghìn đến vài chục nghìn đồng (kiểm tra bảng giá hiện hành). Đặt *Budget alert* ở mức thấp, ví dụ $2/tháng.
4. Kiểm tra key ngay trên server, không dán key vào chat:
   ```bash
   curl -s https://generativelanguage.googleapis.com/v1beta/openai/chat/completions      -H "Authorization: Bearer $AI_API_KEY" -H 'Content-Type: application/json'      -d '{"model":"gemini-2.5-flash","messages":[{"role":"user","content":"Trả lời OK"}],"reasoning_effort":"none"}' | head -c 300
   ```
5. Điền vào `.env.production` trên server (thay 5 dòng `disabled` bằng khối Gemini trong `.env.production.example`):
   `AI_PROVIDER=openai_compatible`, `AI_BASE_URL=https://generativelanguage.googleapis.com/v1beta/openai`, `AI_ALLOW_REMOTE=true`, `AI_MODEL=gemini-2.5-flash`, `AI_API_KEY=...`.
   Nếu Google đã có model Flash mới hơn, đổi `AI_MODEL`. Với model không tắt được chế độ suy nghĩ, đặt `AI_REASONING_EFFORT=low` hoặc `omit`.
6. Xoay key ngay nếu nghi bị lộ: tạo key mới, cập nhật `.env.production`, chạy `docker compose up -d api worker`, xóa key cũ.

## 3. Cấu hình GitHub cho deploy (khoảng 30 phút)

### 3.1 Tạo SSH key riêng cho CI
Key này chỉ dùng để deploy và không có passphrase. Chạy trên máy bạn:
```powershell
ssh-keygen -t ed25519 -f $HOME\.ssh\examai_deploy -C examai-deploy -N '""'
```
Public key (`examai_deploy.pub`) sẽ được đặt lên server ở bước 4.

### 3.2 Environments và secrets
Vào *Settings → Environments* và tạo hai environment:
- `staging`: không cần người duyệt.
- `production`: bật *Required reviewers* (bạn) và chỉ cho phép branch `main`.

Mỗi environment cần 4 secret (đúng tên `deploy.yml` đang dùng):

| Secret | Giá trị |
|---|---|
| `SSH_HOST` | IP hoặc domain server |
| `SSH_USER` | `deploy` |
| `SSH_PRIVATE_KEY` | nội dung `examai_deploy` (private key) |
| `SSH_KNOWN_HOSTS` | kết quả `ssh-keyscan -t ed25519 <IP>`, sau khi đã so fingerprint với console của nhà cung cấp |

`GITHUB_TOKEN` cho GHCR do GitHub tự cấp, không cần tạo thêm.

Nếu chỉ có một server, cho staging và production dùng chung server nhưng khác project compose và khác cổng. Cách đơn giản hơn: bỏ qua staging online, vì staging đã được kiểm tra ở máy local bằng `deploy/staging.ps1`.

### 3.3 Chỉ cần nếu dùng Oracle ARM: build image arm64
Claude có thể làm phần này khi bạn chọn phương án A:
- Thêm `platforms: linux/amd64,linux/arm64` và `docker/setup-qemu-action` (ghim SHA) vào 3 bước build trong `deploy.yml`.
- Kiểm tra các digest base image đã ghim đều là manifest đa kiến trúc. Nếu chưa, chạy lại `scripts/pin-base-images.mjs`.
- Kiểm tra `argon2` có bản build sẵn cho linux-arm64-musl.
- Chạy thử build arm64 ở máy local bằng `docker buildx`.

## 4. Chuẩn bị server (khoảng 1 giờ, Claude hướng dẫn từng lệnh qua SSH)

1. **Cập nhật và tạo user:**
   ```bash
   sudo apt update && sudo apt -y full-upgrade
   sudo adduser --disabled-password deploy
   sudo install -d -m 700 -o deploy -g deploy /home/deploy/.ssh
   # thêm examai_deploy.pub và key cá nhân của bạn vào /home/deploy/.ssh/authorized_keys (quyền 600)
   ```
2. **Khóa SSH** trong `/etc/ssh/sshd_config.d/99-examai.conf`: đặt `PasswordAuthentication no`, `PermitRootLogin no`, `KbdInteractiveAuthentication no`. Giữ phiên SSH cũ mở trong khi thử đăng nhập bằng phiên mới.
3. **Firewall:**
   - Bật `ufw` và chỉ cho phép 22, 80, 443.
   - Trên Oracle, image Ubuntu có sẵn luật `iptables` chặn mọi cổng trừ 22. Phải mở thêm 80 và 443 ở đó, hoặc chuyển hẳn sang ufw.
   - Lưu ý Docker publish cổng sẽ đi vòng qua ufw. `compose.prod.yaml` chỉ publish cổng của Caddy, nên vẫn an toàn.
4. **Cài thêm phần mềm:**
   - `fail2ban` cho sshd.
   - `unattended-upgrades` để tự cài bản vá bảo mật.
   - Swap 2 GB nếu RAM là 4 GB.
5. **Docker:** cài Docker Engine và compose plugin từ repo chính thức của Docker, thêm `deploy` vào nhóm `docker`, rồi kiểm tra bằng `docker run --rm hello-world`.
6. **Thư mục ứng dụng:** tạo `/opt/examai` thuộc user `deploy`. Đặt `compose.prod.yaml`, `deploy/` (hoặc `deploy/compose.release.yaml`) đúng như `remote-deploy.sh` yêu cầu.
7. **Tạo `.env.production` trên server** (`chmod 600`, không bao giờ copy ngược về máy hay đưa vào git):
   - `DOMAIN=<domain thật>`
   - `POSTGRES_PASSWORD=$(openssl rand -base64 48 | tr '+/' '-_' | tr -d '=')`
   - `AI_PROVIDER=disabled`
   - `RESTIC_REPOSITORY=s3:https://s3.<region>.backblazeb2.com/examai-restic-...`
   - `RESTIC_PASSWORD_FILE=/opt/examai/secrets/restic-pass`. File này có quyền 600, cần **bản sao thứ hai cất ngoài server**; mất mật khẩu thì mất toàn bộ backup.
   - `AWS_ACCESS_KEY_ID` và `AWS_SECRET_ACCESS_KEY` là key B2 dành riêng cho restic.
8. **Cấu hình pgBackRest:** điền endpoint, bucket WAL và key riêng vào `deploy/pitr/pgbackrest.conf` (bản trên server).

## 5. Deploy lần đầu (khoảng 1 giờ)

1. Push lên `main` để workflow `deploy.yml` build và đẩy image lên GHCR. Bạn duyệt environment `production`, rồi workflow SSH vào server và chạy `remote-deploy.sh`.
   - Nếu GHCR là private, server cần `docker login ghcr.io` bằng một PAT chỉ có quyền `read:packages`. Cách khác là đặt package ở chế độ public, vì image không chứa bí mật.
2. Job `migrate` chạy `prisma migrate deploy` trước khi `api` và `worker` khởi động.
3. Caddy tự lấy chứng chỉ Let's Encrypt. DNS phải trỏ đúng **trước** bước này, nếu không sẽ dính rate limit.
4. **Tạo admin.** Đặt mật khẩu tạm qua biến môi trường hoặc stdin của lần chạy, không ghi vào lịch sử shell. Admin sẽ bị buộc đổi mật khẩu ở lần đăng nhập đầu.
   ```bash
   docker compose -p examai -f compose.prod.yaml --env-file .env.production run --rm tools pnpm tsx scripts/bootstrap-admin.ts
   ```
   (Xem lệnh chính xác trong `docs/runbooks/`.)
5. **Bạn cần quyết định về dữ liệu:**
   - **Bắt đầu trống:** chỉ tạo admin, rồi import câu hỏi qua giao diện. Cách này đơn giản và sạch nhất.
   - **Mang dữ liệu thật lên:** copy `backups/examai_before_security_hardening_20261126.dump` lên server qua `scp`, restore theo `deploy/restore.sh`, chạy `scripts/revoke-all-sessions.ts`, và yêu cầu 34 user đổi mật khẩu. Các mật khẩu dev và demo phải được reset hết.

## 6. Kiểm tra sau deploy (khoảng 1–2 giờ)

| Kiểm tra | Cách làm | Đạt khi |
|---|---|---|
| AI | Giảng viên tạo job sinh 5 câu từ một tài liệu nhỏ | Job DONE, câu ở trạng thái chờ duyệt; log không chứa key hay nội dung |
| Smoke | `node deploy/staging-smoke.mjs` trỏ vào domain thật, chạy từ máy bạn | Đăng nhập 3 vai trò, thi thử, chấm điểm đều đúng |
| Header và TLS | testssl.sh chạy từ máy bạn vào domain | Hạng A, không có TLS 1.0/1.1, có HSTS |
| ZAP baseline | Chỉ chạy **baseline** (thụ động) vào domain **của bạn** | 0 FAIL |
| Cổng mở | `nmap -Pn -p- <IP>` từ máy bạn | Chỉ 22, 80, 443 |
| Swagger | `GET /api/docs` | 404 |
| Backup | Chạy `deploy/backup.sh`, xem snapshot trong `restic snapshots` | Có snapshot, Healthchecks nhận được ping |
| Restore | Restore vào DB `examai_restore_test` trên server | Số dòng khớp với DB gốc |
| PITR | Lấy mốc thời gian, xóa thử 1 dòng trong DB test rồi khôi phục về mốc | Dòng xuất hiện lại |
| Cảnh báo | `docker stop` api 6 phút | UptimeRobot gửi cảnh báo Telegram, rồi báo phục hồi |
| Restart | Reboot VM | Toàn bộ stack tự lên lại, health xanh |

Không chạy ZAP full scan vào production. Full scan đã chạy trên staging local.

## 7. Vận hành 24/7 chi phí 0

**Cron trên server, user `deploy`:**
- 02:00 hằng ngày: `deploy/backup.sh`, gồm dump, restic, `forget --keep-daily 7 --keep-weekly 4 --keep-monthly 6`, rồi ping Healthchecks.
- Chủ nhật: `restic check`.
- WAL đẩy liên tục bằng `archive_command` của pgBackRest. Full backup mỗi tuần, diff mỗi ngày.

**Hằng tháng (khoảng 30 phút):**
- Diễn tập restore vào DB test và ping check `restore-drill`.
- Xem `pnpm audit` và Dependabot, cập nhật image (`docker compose pull` hoặc push mới để CI build).
- Kiểm tra dung lượng B2 và đĩa VM.

**Bảo mật thường xuyên:**
- `security.yml` chạy trên mỗi push và theo lịch hằng tuần (gitleaks, semgrep, OSV, Trivy).
- `unattended-upgrades` tự vá OS.
- Hằng tuần, xem audit log `selfApproval=true` và các lần đăng nhập thất bại.

**Khi có sự cố:**
- Làm theo `docs/runbooks/`.
- Một người trực là đủ ở quy mô này. Cài app Telegram và UptimeRobot trên điện thoại.
- Có sẵn lệnh rollback image về tag trước (chạy lại `remote-deploy.sh` với tag cũ).

**Giám sát trong máy:** Netdata (`deploy/monitoring/compose.monitoring.yaml`) chỉ bind `127.0.0.1`. Xem bằng SSH tunnel:
```bash
ssh -L 19999:127.0.0.1:19999 deploy@<IP>
```
Netdata Cloud có gói free nếu muốn xem từ xa.

## 8. Thứ tự làm và phân công

| # | Việc | Ai làm | Ước tính |
|---|---|---|---|
| 1 | Commit | Claude | xong |
| 2 | Tạo repo GitHub, push, kiểm tra CI | Bạn, Claude hỗ trợ | 20 phút |
| 3 | Đăng ký Oracle hoặc Hetzner, tạo VM, gửi Claude IP | Bạn | 30–60 phút |
| 4 | Tên miền và DNS | Bạn | 15 phút đến 1 ngày (chờ duyệt `.id.vn`) |
| 5 | B2, UptimeRobot, Healthchecks, Telegram, key Gemini | Bạn | 45 phút |
| 6 | Workflow arm64 (nếu Oracle) | Claude | 30 phút |
| 7 | Chuẩn bị server (mục 4) | Bạn chạy lệnh, Claude soạn và kiểm tra | 1 giờ |
| 8 | GitHub Environments và secrets | Bạn | 15 phút |
| 9 | Deploy lần đầu, tạo admin, chọn dữ liệu | Bạn và Claude | 1 giờ |
| 10 | Kiểm tra mục 6 | Claude soạn lệnh, bạn chạy hoặc duyệt | 1–2 giờ |
| 11 | Cron backup, diễn tập restore, cảnh báo | Bạn và Claude | 1 giờ |

**Tổng: khoảng 1 ngày công**, chưa tính thời gian chờ duyệt tên miền hoặc chờ Oracle có chỗ.

## 9. Quyết định bạn cần đưa ra

1. Chọn phương án A (Oracle, 0 đồng) hay B (Hetzner, khoảng €5/tháng).
2. Chọn tên miền `.id.vn`, DuckDNS hay `.com`.
3. Dữ liệu ban đầu: trống, hay mang 34 user và 1.288 câu hỏi từ máy local lên.
4. ~~Bật AI hay không~~: đã chọn Gemini API (D130). Còn phải chọn gói free hay trả phí theo quyền sử dụng học liệu (mục 2.6).
