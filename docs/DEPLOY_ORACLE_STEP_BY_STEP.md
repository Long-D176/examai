# Deploy ExamAI lên Oracle Cloud Free — từng bước

Lựa chọn đã chốt (2026-11-26):
- **Máy chủ:** Oracle Cloud Always Free (ARM).
- **Tên miền:** `.id.vn` miễn phí.
- **Dữ liệu:** bắt đầu trống.
- **AI:** Gemini gói free, bật ngay.

Kế hoạch tổng thể và lý do chọn nằm ở [DEPLOY_LOW_COST_PLAN.md](DEPLOY_LOW_COST_PLAN.md).

> Quy ước: **[Bạn]** là việc bạn tự làm (tạo tài khoản, nhập thẻ, giữ bí mật). **[Claude]** là việc tôi làm hoặc kiểm tra cùng bạn.
> Không dán mật khẩu, API key hay private key vào chat.

---

## Giai đoạn 1 — Tạo tài khoản (làm song song, 1–2 giờ, có thể phải chờ duyệt)

### 1.1 [Bạn] Oracle Cloud và VM
1. Đăng ký tại `oracle.com/cloud/free`.
   - Chọn **Home Region: Singapore** (`ap-singapore-1`). Region này không đổi được sau khi chọn.
   - Oracle cần thẻ để xác minh. Thẻ chỉ bị giữ thử một khoản nhỏ rồi hoàn lại.
2. Nên nâng lên **Pay As You Go**. Tài khoản vẫn 0 đồng nếu dùng trong hạn mức Always Free, và Oracle không thu hồi VM khi máy ít dùng.
   - Sau khi nâng, vào *Billing → Budgets*, tạo cảnh báo ở mức **$1** để được báo nếu lỡ dùng tài nguyên tính phí.
3. Tạo VM: *Compute → Instances → Create instance*.
   - **Image:** Canonical Ubuntu **24.04** (bản thường, không chọn Minimal).
   - **Shape:** *Ampere* → `VM.Standard.A1.Flex`, **4 OCPU, 24 GB RAM**. Hạn mức free tối đa là 4 OCPU / 24 GB.
   - **Networking:** tạo VCN mới, subnet public, bật *Assign a public IPv4 address*.
   - **SSH keys:** chọn *Generate a key pair*, tải **cả hai** file về và cất kỹ.
     - Hoặc dán public key có sẵn của bạn. Nếu chưa có, tạo trên Windows bằng `ssh-keygen -t ed25519`.
   - **Boot volume:** 100 GB (hạn mức free là 200 GB).
   - Nếu báo *Out of capacity*: đổi *Availability domain*, giảm xuống 2 OCPU / 12 GB, hoặc thử lại sau vài giờ.
4. Mở cổng 80 và 443 ở tầng mạng: *Networking → VCN → Security Lists → Default* → *Add Ingress Rules*. Thêm hai rule:
   - Source `0.0.0.0/0`, TCP, port **80**.
   - Source `0.0.0.0/0`, TCP, port **443**.
5. Ghi lại **Public IP** của VM rồi báo tôi (IP không phải bí mật).

### 1.1b [Bạn] Thay thế đang dùng: AWS Free plan (EC2 t4g.small)
Oracle và Azure từ chối đăng ký (2026-11-27). AWS Free plan đã duyệt: **$100 tín dụng, hết hạn 27/05/2027**. Làm thêm vài tác vụ hướng dẫn trong trang *Explore AWS → Earn AWS credits* để nhận thêm tối đa $100.

1. **Bảo vệ tài khoản trước:**
   - Vào *IAM → Security credentials*, bật **MFA** cho tài khoản root.
   - Vào *Billing → Budgets*, tạo ngân sách **$20/tháng**, cảnh báo qua email. Bước này cũng nằm trong danh sách tác vụ được thưởng tín dụng.
2. Chọn vùng **Asia Pacific (Singapore) `ap-southeast-1`** ở góc trên phải.
3. Vào *EC2 → Launch instance*:
   - **Name:** `examai`
   - **AMI:** Ubuntu Server **24.04 LTS**, kiến trúc **64-bit (Arm)**
   - **Instance type:** **t4g.small** (2 vCPU, 2 GB RAM). Ảnh ExamAI đã build cho ARM.
   - **Key pair:** *Create new key pair*, loại ED25519, định dạng `.pem`. Tải file về và cất kỹ.
   - **Network settings → Edit:**
     - Cho phép SSH **chỉ từ My IP**.
     - Tick *Allow HTTPS traffic* và *Allow HTTP traffic from the internet*.
   - **Storage:** 30 GB **gp3**.
4. Sau khi máy chạy, vào *EC2 → Elastic IPs → Allocate*, rồi *Associate* với máy `examai`. IP này cố định, dùng để trỏ DNS.
5. Ước tính tốn khoảng **$20/tháng** (máy, đĩa, IPv4); con số chưa kiểm tra lại với bảng giá AWS hiện hành. $100 đủ khoảng 5 tháng, có thêm tín dụng thưởng thì đủ cả 6 tháng.
6. **Trước 27/05/2027**: AWS đóng tài khoản khi hết hạn Free plan nếu không nâng cấp. Trước ngày đó cần backup và chuyển sang máy khác (dữ liệu backup nằm sẵn trên B2).

Ở giai đoạn 2, dùng `ssh -i <file.pem> ubuntu@<Elastic-IP>`. Script `server-setup.sh` tự bật swap 2 GB và dùng `ufw` trên AWS.
Nếu build ảnh trên máy 2 GB quá chậm, bật deploy qua GitHub (giai đoạn 7) để GitHub build sẵn ảnh arm64; khi đó server chỉ cần tải ảnh về.

### 1.2 [Bạn] Tên miền `.id.vn`
1. Vào trang chương trình tên miền `.id.vn` miễn phí dành cho người 18–23 tuổi.
   - Đăng ký qua một nhà đăng ký được VNNIC ủy quyền.
   - Hồ sơ cần CCCD; tên miền phải đứng tên chính bạn.
2. Chọn tên, ví dụ `examai-tenban.id.vn`, rồi chờ duyệt (vài giờ đến vài ngày).
3. Khi đã có tên miền và IP VM, tạo bản ghi DNS trong trang quản lý của nhà đăng ký:
   - **A**: `@` → *IP VM*, TTL 300.
   - Không tạo bản ghi AAAA nếu VM chưa có IPv6.
4. Nếu chờ duyệt lâu, có thể dùng tạm `tenban.duckdns.org` (miễn phí, tạo trong 5 phút) và đổi sang `.id.vn` sau.
   - Đổi tên miền chỉ cần sửa `DOMAIN` rồi khởi động lại Caddy.

### 1.3 [Bạn] Gemini API key (gói free)
1. Vào `aistudio.google.com` bằng tài khoản Google, chọn **Get API key → Create API key**. Nên tạo trong một project mới tên `examai`.
2. Vào Google Cloud Console → *APIs & Services → Credentials* → chọn key → *API restrictions* → chỉ chọn **Generative Language API**.
3. Lưu key vào trình quản lý mật khẩu.
4. **Lưu ý gói free:** Google có thể dùng nội dung gửi lên (học liệu, câu hỏi) để cải tiến sản phẩm, và người đánh giá có thể đọc.
   - Gói free cũng giới hạn số request mỗi phút và mỗi ngày.
   - Muốn tránh cả hai, bật billing cho project. Không cần sửa code.

### 1.4 [Bạn] Backblaze B2 cho backup (bắt buộc)
Mỗi lần deploy, script đều chạy backup trước migrate, nên cần chỗ lưu backup ngoài VM.
1. Đăng ký `backblaze.com` → **B2 Cloud Storage**. Gói 10 GB miễn phí, không cần thẻ.
2. Tạo bucket **Private** tên `examai-backup-<chuỗi ngẫu nhiên>`.
3. *Application Keys → Add a New Application Key*:
   - Chỉ cho bucket vừa tạo, quyền *Read and Write*.
   - Lưu `keyID` và `applicationKey` vào trình quản lý mật khẩu.
4. Ghi lại **Endpoint** của bucket (dạng `s3.us-west-004.backblazeb2.com`).

### 1.5 [Bạn] Giám sát, làm sau khi web chạy (0 đồng)
- **UptimeRobot:** monitor HTTPS tới `https://<domain>/api/v1/health/ready`, gửi cảnh báo qua email hoặc Telegram.
- **Healthchecks.io:** một check `examai-backup` chu kỳ 1 ngày, để được báo khi backup không chạy.

---

## Giai đoạn 2 — Chuẩn bị server (khoảng 30 phút) [Bạn chạy, Claude kiểm tra]

Trên máy Windows, mở PowerShell trong thư mục dự án. Thay `<IP>` bằng IP VM và `<key>` bằng đường dẫn private key Oracle đã tải.

1. Đăng nhập lần đầu bằng user `ubuntu` và so fingerprint host key với console Oracle. Gõ `yes` nếu khớp:
   ```powershell
   ssh -i <key> ubuntu@<IP>
   ```
2. Mở một PowerShell khác, chép script cài đặt lên server:
   ```powershell
   scp -i <key> deploy/server-setup.sh ubuntu@<IP>:/tmp/
   ```
3. Quay lại phiên SSH và chạy script. Mất khoảng 5–10 phút; script cài Docker, restic, jq, fail2ban, tạo user `deploy`, mở 80/443 và khóa SSH chỉ dùng key:
   ```bash
   bash /tmp/server-setup.sh
   ```
4. **Giữ nguyên phiên cũ**, mở phiên mới kiểm tra đăng nhập bằng user `deploy`. Nếu đăng nhập được thì mới đóng phiên cũ.
   ```powershell
   ssh -i <key> deploy@<IP>
   ```

## Giai đoạn 3 — Đưa mã nguồn lên server

Không cần cấp quyền GitHub cho server: đóng gói đúng commit hiện tại ở máy rồi chép lên.
```powershell
git archive -o $env:TEMP\examai.tar HEAD
```
```powershell
scp -i <key> $env:TEMP\examai.tar deploy@<IP>:/tmp/examai.tar
```
Trên server (user `deploy`):
```bash
tar -xf /tmp/examai.tar -C /opt/examai && rm /tmp/examai.tar && ls /opt/examai
```

## Giai đoạn 4 — Cấu hình bí mật trên server (chỉ nằm trên server)

Tất cả chạy trên server bằng user `deploy`.

1. Tạo cấu hình chạy ứng dụng. `openssl` sinh mật khẩu Postgres ngay tại chỗ; mật khẩu không hiện ra màn hình.
   ```bash
   umask 077
   cat > /etc/examai/runtime.env <<EOF
   DOMAIN=<tên-miền-của-bạn>
   POSTGRES_DB=examai
   POSTGRES_PASSWORD=$(openssl rand -base64 48 | tr '+/' '-_' | tr -d '=\n')
   AI_PROVIDER=openai_compatible
   AI_BASE_URL=https://generativelanguage.googleapis.com/v1beta/openai
   AI_ALLOW_REMOTE=true
   AI_MODEL=gemini-3.8-flash
   AI_REASONING_EFFORT=none
   AI_SLOT_CONCURRENCY=1
   AI_RATE_LIMIT_RETRIES=3
   EOF
   ```
2. Thêm Gemini key bằng lệnh `read -s`, để key không xuất hiện trên màn hình hay trong lịch sử shell:
   ```bash
   read -rs -p 'Gemini API key: ' k && printf 'AI_API_KEY=%s\n' "$k" >> /etc/examai/runtime.env && unset k && echo
   ```
3. Thử gọi Gemini một lần bằng key vừa lưu:
   ```bash
   set -a; . /etc/examai/runtime.env; set +a
   curl -s "$AI_BASE_URL/chat/completions" -H "Authorization: Bearer $AI_API_KEY" -H 'Content-Type: application/json' \
     -d '{"model":"'"$AI_MODEL"'","messages":[{"role":"user","content":"Trả lời đúng chữ OK"}],"reasoning_effort":"none"}' | jq -r '.choices[0].message.content // .error.message'
   ```
   - Kết quả đúng là `OK`.
   - Nếu báo model không tồn tại, mở AI Studio xem tên model Flash hiện hành rồi sửa `AI_MODEL` trong file.
4. Cấu hình backup (restic + B2):
   ```bash
   read -rs -p 'Mật khẩu mã hóa backup (tự đặt, LƯU VÀO PASSWORD MANAGER): ' p && printf '%s\n' "$p" > /etc/examai/restic-password && unset p && echo
   read -rs -p 'B2 keyID: ' a && echo && read -rs -p 'B2 applicationKey: ' s && echo
   cat > /etc/examai/backup.env <<EOF
   export RESTIC_REPOSITORY=s3:https://<endpoint-B2>/<tên-bucket>
   export RESTIC_PASSWORD_FILE=/etc/examai/restic-password
   export AWS_ACCESS_KEY_ID=$a
   export AWS_SECRET_ACCESS_KEY=$s
   EOF
   unset a s
   set -a; . /etc/examai/backup.env; set +a; restic init
   ```
   **Mất mật khẩu mã hóa backup thì mất toàn bộ backup.** Hãy cất nó ở nơi khác ngoài server.

## Giai đoạn 5 — Khởi động lần đầu và tạo admin

1. Build và chạy. Build lần đầu trên ARM mất khoảng 10–15 phút. Caddy tự xin chứng chỉ Let's Encrypt, nên **DNS phải trỏ đúng IP trước bước này**.
   ```bash
   cd /opt/examai
   docker compose -p examai-production --env-file /etc/examai/runtime.env -f compose.prod.yaml up -d --build --wait
   docker compose -p examai-production --env-file /etc/examai/runtime.env -f compose.prod.yaml ps
   ```
2. Tạo admin, thay `<email>` bằng email của bạn. Mật khẩu tạm chỉ in ra **một lần**; lưu ngay vào trình quản lý mật khẩu.
   ```bash
   docker compose -p examai-production --env-file /etc/examai/runtime.env -f compose.prod.yaml run --rm tools pnpm exec tsx scripts/bootstrap-admin.ts <email>
   ```
3. Mở `https://<tên-miền>`, đăng nhập. Hệ thống sẽ bắt đổi mật khẩu ngay lần đầu.
4. Chạy backup lần đầu và bật lịch backup hằng ngày:
   ```bash
   set -a; . /etc/examai/backup.env; set +a
   EXAMAI_COMPOSE_PROJECT=examai-production EXAMAI_DATABASE=examai EXAMAI_ENV_FILE=/etc/examai/runtime.env bash /opt/examai/deploy/backup.sh
   restic snapshots
   ( crontab -l 2>/dev/null; echo "0 19 * * * /bin/bash -c 'cd /opt/examai && set -a; . /etc/examai/backup.env; set +a; EXAMAI_COMPOSE_PROJECT=examai-production EXAMAI_DATABASE=examai EXAMAI_ENV_FILE=/etc/examai/runtime.env /bin/bash /opt/examai/deploy/backup.sh' >> /var/lib/examai/backup.log 2>&1" ) | crontab -
   Server dùng giờ UTC: `0 19 * * *` là 02:00 giờ Việt Nam. Lệnh phải `cd /opt/examai` vì `backup.sh` đọc `compose.prod.yaml` theo đường dẫn tương đối.
   ```

## Giai đoạn 6 — Kiểm tra sau deploy [Claude soạn lệnh, bạn chạy hoặc duyệt]

| Kiểm tra | Đạt khi |
|---|---|
| `https://<domain>` | Có ổ khóa, chứng chỉ Let's Encrypt |
| `https://<domain>/api/docs` | 404 (Swagger tắt) |
| `https://<domain>/api/v1/health/ready` | 200 |
| Quét cổng từ máy bạn: `Test-NetConnection <IP> -Port 5432` | Không mở; chỉ 22/80/443 mở |
| Tạo môn, tài khoản GV, rồi dùng tài khoản GV tạo job AI sinh 3 câu từ một tài liệu nhỏ | Job xong, câu ở trạng thái chờ duyệt |
| Reboot VM (`sudo reboot`) | Sau khoảng 2 phút web tự chạy lại |
| `restic snapshots` hôm sau | Có snapshot mới lúc 02:00 |

## Giai đoạn 7 — Deploy tự động từ GitHub (làm sau khi giai đoạn 1–6 ổn)

Mỗi lần push lên `main` mà CI và Security đều xanh, GitHub sẽ build ảnh amd64 + arm64 lên GHCR. Sau khi bạn bấm duyệt, GitHub SSH vào server để backup, migrate, deploy, smoke test và tự rollback ảnh nếu lỗi. Khi tới bước này tôi sẽ hướng dẫn chi tiết:
1. Tạo SSH key riêng cho CI. Thêm 4 secret `SSH_HOST`, `SSH_USER`, `SSH_PRIVATE_KEY`, `SSH_KNOWN_HOSTS` vào Environment `production`, và bật *Required reviewers*.
2. Trên server: tạo `/etc/examai/deploy.env` (`SMOKE_ORIGIN`, `SMOKE_EMAIL`, `SMOKE_PASSWORD_FILE`) và một tài khoản smoke quyền thấp đã đổi mật khẩu. Sau đó `docker login ghcr.io` bằng PAT chỉ có quyền `read:packages`.
3. Vào *Settings → Secrets and variables → Actions → Variables*, tạo biến `DEPLOY_ENABLED=true`. Chưa có biến này thì workflow Deploy không chạy, kể cả bước build ảnh.
4. Staging online đang tắt vì chỉ có một máy (trùng cổng 80/443). Có máy thứ hai thì đặt biến repo `STAGING_ENABLED=true`.

Cho tới lúc đó, cập nhật thủ công bằng cách lặp lại giai đoạn 3 rồi chạy lại lệnh `up -d --build --wait` ở giai đoạn 5. Nên chạy backup trước.
