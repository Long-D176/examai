# Vận hành và bàn giao

Hướng dẫn từ VPS trắng đến pilot: [deploy/README.md](../deploy/README.md). Kiểm chứng staging và lệnh chạy lại:
[SECURITY_VERIFY.md](../deploy/SECURITY_VERIFY.md); tiến độ thật ở checklist hoàn thiện bảo mật (chỉ lưu ở máy) và tóm tắt trong [SECURITY_HARDENING_REPORT.md](SECURITY_HARDENING_REPORT.md).
Runbook: [API](runbooks/api-khong-phan-hoi.md), [DB](runbooks/db-day-dia.md), [worker](runbooks/worker-qua-han.md),
[khôi phục](runbooks/khoi-phuc-backup.md), [rollback](runbooks/rollback.md), [xâm nhập](runbooks/nghi-xam-nhap.md),
[lộ đề](runbooks/lo-de-thi.md), [Ollama](runbooks/ollama-mat-ket-noi.md), [đóng băng trước thi](runbooks/dong-bang-truoc-thi.md).
Giám sát và WAL: [monitoring](../deploy/monitoring/README.md), [PITR](../deploy/pitr/README.md).

## Nhập độ khó do người duyệt quyết định

Điền `reviewer_decision` bằng đúng `EASY`, `MEDIUM` hoặc `HARD` trong bản sao CSV đề xuất;
giữ `question_id`. Script không đọc `de_xuat_do_kho`, không tự duyệt hay sửa nội dung câu.
Dòng quyết định trống được bỏ qua; nhãn/UUID sai được đếm `invalid`. Header thiếu/trùng,
CSV hỏng hoặc ID lặp làm từ chối toàn bộ file trước khi ghi. Hỗ trợ UTF-8 BOM, CSV có dấu phẩy,
dấu ngoặc kép và xuống dòng trong ô.

Đặt `DATABASE_URL` tường minh vào database đích. Sao lưu bằng `scripts/backup.ps1` và kiểm tra
bản sao lưu đúng database trước khi dùng `--apply --backup-confirmed`. Cờ xác nhận là lời xác nhận
của người vận hành, không tự tạo hoặc xác minh backup. Trong đợt handoff chỉ dùng `examai_ai_test`.

```powershell
$env:DATABASE_URL = 'postgresql://examai:examai@localhost:5432/examai_ai_test?schema=public'
pnpm exec tsx scripts/difficulty-import.ts data/derived/audit/difficulty_20261113/difficulty_proposals_1080.csv
# Chỉ sau khi người duyệt đã điền quyết định và đã sao lưu database đích:
pnpm exec tsx scripts/difficulty-import.ts reviewed.csv --apply --backup-confirmed
```

Mặc định chỉ in số dòng trống/sai, câu thiếu, không đủ điều kiện, đủ điều kiện và đã ghi.
Chỉ câu `PENDING` + `UNKNOWN` tại thời điểm lấy khóa `FOR UPDATE` được cập nhật; mỗi lần cập nhật
tăng `version` và `updatedAt`, giữ nguyên nội dung, đáp án, trạng thái duyệt, audit và snapshot đề thi.
Cả lô dùng một transaction: lỗi ghi sẽ rollback toàn bộ. Chạy lại bỏ qua câu đã có độ khó.
Script không tự nạp `.env`; lỗi không in URL kết nối hoặc nội dung CSV.

Agent phải cung cấp:
- .env.example không chứa khóa thật: DATABASE_URL, SESSION_SECRET nếu cần, APP_ORIGIN, PORT, AI_PROVIDER, AI_BASE_URL, AI_API_KEY, AI_MODEL, UPLOAD_DIR.
- compose.yaml với database volume, API, worker, web; healthcheck và startup dependencies.
- Scripts cài dependencies, migrate, seed, dev, build, lint, typecheck, test, test:e2e, test:load.
- README với lệnh thực tế đã chạy cho Docker và local, tài khoản demo chỉ dùng dev.
- Production checklist ngắn: TLS, Secure cookies, session expiry, allowlist origin, secrets qua môi trường, giới hạn upload/request, backup.
- Worker graceful shutdown/recovery, retry hữu hạn và quan sát số job fail/attempt quá hạn.
- Backup bằng pg_dump; thử pg_restore vào database khác; không restore đè dữ liệu người dùng để test.
- Dọn temporary uploads theo retention được cấu hình; không tự xóa source input.
- Endpoint metrics/log request_id, tránh log nội dung nhạy cảm.

## Lỗi, giới hạn request và file tải lên

- Lỗi hệ thống (HTTP 500) được ghi một dòng JSON `request_failed` gồm `requestId`, method, path, tên/mã lỗi và dòng đầu
  thông điệp — không có body, cookie hay tham số. Dùng `requestId` trong phản hồi lỗi để tìm dòng log tương ứng.
- Body JSON quá giới hạn của Express (100 KB) trả 413; JSON hỏng trả 400. Tệp PDF giới hạn bởi `MAX_UPLOAD_BYTES`.
- PDF phải có chữ ký `%PDF-` ở đầu tệp (đuôi `.pdf` hay MIME do trình duyệt gửi là chưa đủ). Tài liệu và các chunk được
  ghi trong một giao dịch; ghi lỗi thì file vừa lưu bị xóa.
- API dọn file mồ côi trong `UPLOAD_DIR/knowledge` khi khởi động và mỗi giờ: chỉ file `.pdf` cũ hơn
  `UPLOAD_ORPHAN_RETENTION_HOURS` (mặc định 24) **và** không có `KnowledgeDocument` nào tham chiếu. Đặt `0` để tắt.

## Docker Compose: dữ liệu bền vững, quyền và healthcheck

- PDF gốc giảng viên tải lên nằm trong volume `examai_uploads` (mount `/app/uploads` của API), không còn nằm trong lớp ghi
  của container: tạo lại container API không mất file. Database nằm trong volume `examai_postgres`.
- API và worker chạy bằng user `node` (không phải root). Volume uploads mới được tạo với quyền của user này.
  Volume `examai_uploads` tạo trước khi đổi sang user `node` (nếu có) cần `docker compose run --rm -u root api chown -R node:node /app/uploads`.
- Worker có healthcheck: khỏe khi vòng chấm bài quá hạn chạy thành công trong 60 giây gần nhất (file `WORKER_HEARTBEAT_FILE`).
  `docker compose ps` hiện `unhealthy` khi worker mất kết nối database hoặc vòng chấm bài lỗi liên tục.
- Sao lưu gồm cả database và uploads: `scripts/backup.ps1`; khôi phục thử: `scripts/restore-test.ps1` (xem README).
- Dependency: CI chặn advisory mức cao (`pnpm audit --prod --audit-level high`). Bản vá cho dependency gián tiếp ghi trong
  `overrides` của `pnpm-workspace.yaml`; gỡ từng dòng khi gói cha đã tự nâng.

Sản phẩm đích bắt buộc chạy local. Triển khai production công khai là bước riêng cần người dùng chỉ định hạ tầng và cho phép.


## Chạy AI sinh câu hỏi với model cục bộ

Mặc định `AI_PROVIDER=mock` (chỉ cho test/demo, giao diện ghi `DEMO · MOCK`). Provider thật là bất
kỳ server nào có `/v1/chat/completions` tương thích OpenAI. Học liệu không rời máy: worker từ chối
`AI_BASE_URL` không phải máy cục bộ (mã `REMOTE_ENDPOINT_NOT_ALLOWED`) trừ khi đặt
`AI_ALLOW_REMOTE=true` một cách tường minh.

### Cài Ollama và model (Windows, GPU 6 GB)

```powershell
winget install --id Ollama.Ollama          # ~1 GB
ollama pull qwen3:4b-instruct-2507-q4_K_M  # ~2,5 GB, bản không suy nghĩ — model mặc định (D42)
ollama pull qwen3:4b                       # tuỳ chọn: bản Thinking-2507, dùng để so sánh
ollama list
```

`qwen3:8b` (~5,2 GB) sát giới hạn 6 GB VRAM và có thể tràn sang CPU, chậm đi nhiều. Lần gọi đầu
tiên sau khi Ollama khởi động mất ~2 phút để nạp model lên GPU; `AI_REQUEST_TIMEOUT_MS` mặc định
240000 đã tính đến điều này.

### Cấu hình

Worker chạy trực tiếp trên máy (`pnpm dev`):

```
AI_PROVIDER=openai_compatible
AI_BASE_URL=http://127.0.0.1:11434/v1
AI_MODEL=qwen3:4b-instruct-2507-q4_K_M
```

Worker chạy trong Docker Compose: đổi `AI_BASE_URL=http://host.docker.internal:11434/v1`
(`compose.yaml` đã khai báo `host.docker.internal:host-gateway`). Nếu container không gọi được
Ollama, cho Ollama nghe mọi interface bằng biến môi trường người dùng `OLLAMA_HOST=0.0.0.0:11434`
rồi khởi động lại Ollama. Trên máy phát triển (Docker Desktop 4.91, Windows 11) **không cần**: container
gọi được Ollama nghe `127.0.0.1:11434` qua `host.docker.internal` (đã kiểm 2026-11-13). API cần cùng `AI_PROVIDER`/`AI_MODEL` để ghi đúng provider vào job và để giao
diện biết phải bắt buộc tài liệu nguồn.

Kiểm tra nhanh endpoint:

```powershell
Invoke-RestMethod http://127.0.0.1:11434/v1/models
```

### Hành vi và giới hạn vận hành

- Mỗi câu hỏi lấy một cửa sổ 1–vài chunk liền nhau, trải đều trên tài liệu; tối đa
  `AI_MAX_ATTEMPTS_PER_QUESTION` (mặc định 3) lần thử mỗi câu. Mỗi câu hợp lệ tốn 2 lần gọi
  (sinh + tự kiểm) cộng 3 lần kiểm phương án sai. Trên RTX 4050 6 GB với `qwen3:4b`: trung vị ~8,8 s/câu,
  p95 ~21 s (có sinh lại), nên 20 câu ≈ 3–5 phút.
- Worker xử lý tối đa một job AI tại một thời điểm, gia hạn lease mỗi `AI_JOB_LEASE_SECONDS/3`
  giây. Vòng chấm bài quá hạn chạy độc lập, không bị job AI chặn.
- Worker dừng (SIGTERM/SIGINT): job đang chạy được trả về `PENDING`, các câu đã lưu được giữ.
  Worker chết đột ngột: job được nhận lại khi lease hết hạn, chỉ sinh các vị trí còn thiếu
  (unique `jobId, slot`). Quá 3 lần nhận: `FAILED` với `LEASE_EXPIRED_RETRIES_EXHAUSTED`. Job được trả về hàng đợi khi tắt worker ở lượt thứ 3: `FAILED` với `SHUTDOWN_RETRIES_EXHAUSTED`.
- Log của worker chỉ ghi id job, mã lỗi, số lượng; không ghi học liệu, câu hỏi hay đáp án.
- Ollama tắt hoặc treo: job `FAILED` với `PROVIDER_UNREACHABLE` hoặc `PROVIDER_TIMEOUT`; luồng thi
  không bị ảnh hưởng.

### Bộ đo chất lượng (Python, không cần GPU cho phần dữ liệu)

```powershell
cd ml
python -m venv .venv; .venv\Scripts\python -m pip install pytest
.venv\Scripts\python -m pytest
.venv\Scripts\python -m examai_ml prepare
.venv\Scripts\python -m examai_ml eval --base-url http://127.0.0.1:11434/v1 --model qwen3:4b --label baseline --report ..\docs\AI_EVAL_REPORT.md
```
## Điều chỉnh tốc độ AI và gợi ý tương tự (2026-11-17)

Mặc định `AI_DISTRACTOR_CHECK=separate` (tuần tự, dừng sớm), `AI_SLOT_CONCURRENCY=1`. Không dùng `batched` cho học liệu thực: đo trên 50 câu có nhãn báo nhầm 12/38 câu tốt (separate 1/38) mà chỉ nhanh hơn ~3% đầu-cuối (D80).

**Tăng tốc khuyến nghị (D81):** đặt biến môi trường `OLLAMA_NUM_PARALLEL=2` cho tiến trình Ollama (Windows: `setx OLLAMA_NUM_PARALLEL 2` rồi thoát và mở lại Ollama) và `AI_SLOT_CONCURRENCY=2` trong `.env`, sau đó `docker compose up -d worker`. Đo trên RTX 4050 6 GB: 7,6 → 4,3 s/câu, VRAM ~3,8 GB. Chỉ đặt concurrency 2 khi Ollama đã chạy song song; nếu không sẽ chậm hơn một chút.

Chỉ tăng `AI_SLOT_CONCURRENCY` lên 2–4 khi endpoint/GPU còn dung lượng và hỗ trợ nhiều request. Với Ollama, cần cấu hình `OLLAMA_NUM_PARALLEL` trên tiến trình Ollama (không phải worker); chế độ `parallel` gửi ba request kiểm cùng lúc. Theo dõi VRAM, timeout, stats.modelCalls/durationMs và tỷ lệ câu lỗi. GPU nhỏ nên giữ 1. Giá trị không hợp lệ quay về 1; ngoài khoảng được giới hạn 1..4. Không cần thêm HTTP client.

`SIMILARITY_MIN_SCORE` (trống = 0.45) là ngưỡng lexical cho API/worker; embedding dùng ngưỡng cosine cố định 0.80/0.90 (D79). Khuyến nghị `AI_EMBEDDING_MODEL=qwen3-embedding:0.6b` sau `ollama pull qwen3-embedding:0.6b`; `AI_EMBEDDING_MODEL` rỗng giữ lexical thuần local. Nếu bật embedding, API cần truy cập endpoint `/v1/embeddings` của provider đã cấu hình và model hỗ trợ embedding. Chỉ gửi thân câu/đáp án trong phạm vi người gọi; không gửi context. Ngoài danh sách local cần `AI_ALLOW_REMOTE=true` và quyền sử dụng dữ liệu được xác nhận. Lỗi embedding quay về lexical. API nhận các biến này từ `env_file`; Compose truyền rõ ba biến worker mới.
