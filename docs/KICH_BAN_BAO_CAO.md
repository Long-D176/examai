# Kịch bản báo cáo ExamAI

Thời lượng gợi ý: 12–15 phút trình bày + 5 phút demo + hỏi đáp. Số liệu lấy từ `docs/TEST_REPORT.md`,
`docs/AI_EVAL_REPORT.md`, `docs/qa100/REPORT.md` (cập nhật đến 18/11/2026). Nên đọc lại các file này trước khi
báo cáo vì số test có thể đã thay đổi.

---

## 1. Mở đầu (1 phút)

**Nói:**
> "Em/nhóm em xin trình bày ExamAI — hệ thống khảo thí trắc nghiệm trực tuyến có module AI hỗ trợ giảng viên
> sinh câu hỏi từ tài liệu. Điểm khác của hệ thống là AI chỉ *đề xuất*, mọi câu hỏi đều phải qua giảng viên
> duyệt trước khi vào đề thi."

**Slide:** tên đề tài, thành viên, 1 câu mô tả.

## 2. Bài toán và mục tiêu (1–2 phút)

- Vấn đề: soạn ngân hàng câu hỏi tốn công; thi trực tuyến dễ mất bài khi mất mạng, hết giờ, bấm nộp hai lần; dễ rò
  đáp án qua API.
- Mục tiêu:
  1. Ứng dụng chạy được từ đầu đến cuối cho 3 vai trò: Admin, Giảng viên, Thí sinh.
  2. Làm bài an toàn: lưu tự động, chống mất dữ liệu, chấm điểm chính xác, không rò đáp án.
  3. AI sinh câu hỏi từ PDF của giảng viên, có kiểm duyệt.
- Ngoài phạm vi (nói rõ ngay từ đầu để tránh bị hỏi): tự luận, nhiều đáp án đúng, webcam/chống gian lận tự động,
  adaptive testing, tích hợp LMS.

## 3. Kiến trúc và công nghệ (2 phút)

**Slide sơ đồ:** Web (React + Vite) → API (NestJS REST) → PostgreSQL (Prisma) ← Worker (Node) → Ollama (Qwen3 chạy
local). Toàn bộ chạy bằng Docker Compose.

**Điểm nhấn kỹ thuật nên nói:**
- PostgreSQL là nguồn dữ liệu duy nhất; không cần Redis/WebSocket. Job AI/import dùng hàng đợi trong DB với
  lease/retry, `SKIP LOCKED`.
- Đăng nhập bằng token opaque trong cookie HttpOnly, SameSite=Lax, chống CSRF, phân quyền theo từng đối tượng.
- AI chạy local (Ollama trên GPU 6 GB) → học liệu không gửi ra dịch vụ ngoài.
- Không bao giờ gọi AI trong lúc thí sinh làm bài hay trong transaction chấm điểm: AI lỗi không ảnh hưởng kỳ thi.

## 4. Chức năng theo vai trò (3 phút)

**Admin:** quản lý tài khoản, lớp hành chính, học kỳ (danh mục cố định 33 kỳ), lớp học phần, phân công môn, tổ chức
kỳ thi tập trung, xem audit log. Admin *không* mặc định xem được đáp án/bài làm.

**Giảng viên:**
- Ngân hàng câu hỏi: tạo tay, import CSV/JSON/JSONL (có preview, báo dòng lỗi, nhập lại không nhân bản).
- Vòng đời câu: DRAFT → PENDING → APPROVED; sửa câu đã duyệt sẽ quay về PENDING và tăng version.
- Tạo đề theo ma trận độ khó (Dễ/TB/Khó × số câu × trọng số); hệ thống báo thiếu câu cụ thể, không tự đổi độ khó.
- Công bố kỳ thi: chụp snapshot toàn bộ câu hỏi → sửa ngân hàng sau đó không làm đổi đề.
- Hai chế độ: đồng bộ (cùng giờ) và bất đồng bộ (mỗi lượt có deadline riêng, cấu hình số lượt).
- Thống kê theo câu/độ khó; chọn công bố điểm/đáp án/lời giải sau khi kỳ thi đóng.
- Gợi ý câu gần trùng (TF-IDF + Jaccard, tùy chọn embedding).

**Thí sinh:** danh sách kỳ thi, bắt đầu/tiếp tục, làm bài (đổi đáp án, đánh dấu xem lại), xác nhận nộp, xem kết quả
khi được công bố, lịch sử bài làm.

## 5. Điểm kỹ thuật cốt lõi khi làm bài (2 phút) — phần nên nhấn mạnh

- Xáo trộn câu/phương án một lần và lưu lại → refresh hay đăng nhập lại vẫn giữ nguyên thứ tự.
- Bấm "Bắt đầu" hai lần đồng thời → chỉ tạo đúng một lượt làm bài (unique constraint + xử lý race).
- Lưu đáp án theo revision tăng dần: gửi lại cùng dữ liệu → ack; dữ liệu cũ/xung đột → 409. UI chỉ báo "đã lưu" khi
  server xác nhận.
- Hết giờ: worker tự nộp bài quá hạn; API cũng tự kiểm deadline nên không phụ thuộc worker. Save/submit/timeout
  khóa cùng hàng và dùng giờ của DB.
- Chấm điểm thuần xác định từ snapshot: `Điểm = 10 × tổng trọng số câu đúng / tổng trọng số`, làm tròn half-up 2 chữ
  số bằng decimal.
- DTO thí sinh xây bằng allowlist → không rò đáp án/lời giải qua response.

## 6. Module AI (3 phút)

**Quy trình:** PDF có text → chia đoạn theo trang (1.600 ký tự, overlap 200) → chọn đoạn → Qwen3 sinh câu (JSON)
→ kiểm tra 2 lớp (cấu trúc + model tự giải lại, kiểm từng phương án sai, phát hiện chữ hỏng, gần trùng) → câu nháp
kèm nguồn trang → **giảng viên duyệt**.

**Dữ liệu:** 1.279 bản ghi từ ViCS-MCQ (CC BY 4.0) và AIO-2025 (CC BY-NC 4.0); làm sạch, khử trùng, chia
train/val/test theo context.

**Thử nghiệm và kết quả (50 câu, AI chấm):**

| | Baseline qwen3:4b | Worker + qwen3:4b | Worker + qwen3:4b-instruct (chốt) |
|---|---|---|---|
| Đúng kiến thức | 43/50 | 46/50 | **49/50** |
| Chỉ một đáp án đúng | 38/50 | 42/50 | **44/50** |
| Dùng được ngay | 23/50 | 28/50 | **32/50** |
| Thời gian/câu (trung vị) | 4,4 s | 8,8 s | 9,2 s |

- Tập đo độc lập mới (50 context chưa dùng để chỉnh luật): đạt 46/50 (Claude chấm), 43/50 (Codex chấm mù).
- Đã thử fine-tune QLoRA trên Colab T4: eval loss giảm 0,587 → 0,507 nhưng tỷ lệ đạt cấu trúc *giảm* (97,7% → 87,2%)
  → quyết định giữ model gốc. Đây là kết quả âm nên nói thẳng — thể hiện có đánh giá chứ không chỉ huấn luyện.

**Thông điệp chốt:** "Validation kỹ thuật tăng chất lượng rõ rệt, nhưng chỉ khoảng 2/3 câu dùng được ngay, nên
duyệt của giảng viên là bắt buộc — đó là thiết kế, không phải thiếu sót."

## 7. Kiểm thử và chất lượng (1–2 phút)

Số liệu vòng QA 18/11/2026:
- Unit: API 118, worker 145, web 46; integration 32 + 16; academic E2E 10/10; E2E 23/23; pytest 125 — đều đạt.
- Lint/typecheck/build đạt.
- Đo tải 100 thí sinh (14/11): save p95 24 ms, submit p95 75 ms, 0% lỗi (mục tiêu: < 1 s / < 2 s / < 1%).
- Backup/restore có script kiểm checksum, đối chiếu số dòng, từ chối restore đè DB thật.
- Kiểm toán độc lập 14/11 và QA100: tìm và sửa lỗi API học kỳ chưa khóa (QA-001).

## 8. Demo (5 phút)

Thứ tự demo gợi ý (đã seed sẵn, tài khoản demo mật khẩu `Demo123!`):
1. Giảng viên: upload PDF → sinh câu AI → xem cảnh báo → sửa và chấp nhận một câu.
2. Giảng viên: tạo đề theo ma trận → công bố.
3. Thí sinh: làm bài → refresh trang (thứ tự giữ nguyên, đáp án vẫn còn) → nộp.
4. Giảng viên: đóng kỳ thi → công bố điểm → xem thống kê.
5. Thí sinh: xem kết quả.

Chuẩn bị sẵn: Ollama đã nạp model (lần nạp đầu mất ~2 phút), video quay dự phòng nếu máy demo lỗi.

## 9. Hạn chế (2 phút) — nói chủ động, đừng chờ bị hỏi

**Về AI**
1. Đánh giá chất lượng câu sinh do **AI chấm** (Claude và Codex), chưa có người có chuyên môn chấm; file
   `review_50.csv` cho chuyên gia vẫn trống. Mẫu 50 câu → khoảng tin cậy rộng (~±10 điểm %).
2. Còn lọt câu có hai đáp án gần đồng nghĩa hoặc cần suy luận mới thấy; câu bịa khái niệm; chữ hỏng không theo mẫu.
3. Thiên lệch độ dài: đáp án đúng là phương án dài nhất ~50% (ngẫu nhiên là 25%) → dễ đoán.
4. Tập đánh giá là câu Khoa học máy tính công khai, context ngắn — chưa đại diện cho tài liệu PDF dài thực tế.
5. Chậm: ~9 giây/câu, p95 ~18–20 giây trên GPU laptop 6 GB; chỉ thử model 4B, chưa thử model lớn hơn.
6. Không hỗ trợ PDF scan (cần OCR — ngoài phạm vi).
7. Cờ "model giải ra đáp án khác" gần như không chỉ ra câu lưu sai đáp án; chỉ có ích để khoanh vùng.

**Về dữ liệu và bản quyền**
8. Một nguồn là CC BY-NC 4.0 → hạn chế dùng thương mại; nhãn giấy phép của người đăng không chứng minh quyền với mọi
   học liệu gốc.
9. Ngân hàng câu nhập vào chưa được xác nhận đúng kiến thức; độ khó do AI đề xuất, cần giảng viên phân loại.

**Về hệ thống**
10. Chưa triển khai production công khai; mới chạy local bằng Docker Compose. CI từ xa chưa xác nhận.
11. QA100 chưa đạt đủ: chưa kiểm mất mạng thật, worker chết giữa giờ thi qua UI, ma trận quyền 106 endpoint ×
    5 danh tính, chấm điểm biên .005 qua HTTP, đo tải lại sau lần sửa khóa dòng.
12. Còn 1 lỗ hổng mức high trong thư viện phụ thuộc (picomatch 4.0.7), chưa có bản vá.
13. Chưa kiểm khả năng truy cập (accessibility), bàn phím, toàn bộ trạng thái loading/lỗi trên mobile.
14. Phạm vi nghiệp vụ v1: chỉ trắc nghiệm một đáp án; không sửa điểm thủ công; không chống gian lận (thời gian xem
    câu chỉ là số liệu học tập, không dùng kết luận gian lận).

## 10. Hướng phát triển (1 phút)

- Mời giảng viên chuyên môn chấm 50 câu để có số liệu thật.
- Thử model lớn hơn (qwen3:8b) hoặc GPU mạnh hơn; giảm thiên lệch độ dài.
- OCR cho PDF scan; hỗ trợ nhiều đáp án đúng, tự luận.
- Hoàn thiện QA100 (offline, ma trận quyền, đo tải lại), triển khai production và CI.

## 11. Kết luận (30 giây)

> "ExamAI đã chạy được toàn luồng cho ba vai trò, đảm bảo toàn vẹn bài thi bằng transaction và snapshot, và có module
> AI chạy local giúp giảng viên soạn câu nhanh hơn. Chúng em đo và ghi rõ giới hạn: AI là công cụ hỗ trợ, quyết định
> cuối cùng vẫn thuộc về giảng viên."

---

## Câu hỏi hay gặp — chuẩn bị trước

| Câu hỏi | Gợi ý trả lời |
|---|---|
| Sao không fine-tune? | Đã thử QLoRA; loss giảm nhưng chất lượng cấu trúc giảm, nên giữ model gốc + luật kiểm tra. |
| Ai chấm chất lượng AI? | Hai AI (Claude, Codex chấm mù), chưa phải chuyên gia — đây là hạn chế đã ghi. |
| Mất mạng giữa giờ thi? | Chỉ dữ liệu server đã xác nhận được tính; UI báo rõ câu chưa lưu; đồng hồ không dừng. |
| Nộp hai lần / hết giờ đúng lúc bấm nộp? | Khóa cùng hàng attempt, chỉ finalize một lần, retry trả trạng thái. |
| Sao không dùng ChatGPT/API ngoài? | Bảo vệ học liệu của giảng viên; chạy local, có cấu hình nhưng mặc định chặn gửi ra ngoài. |
| Có chống gian lận không? | Ngoài phạm vi v1; hệ thống cố ý không tự kết luận gian lận. |
| Chịu được bao nhiêu người? | Đã đo 100 thí sinh đồng thời, p95 save 24 ms, 0% lỗi; chưa đo quy mô lớn hơn. |
