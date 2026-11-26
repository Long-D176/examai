# Milestone triển khai

Các tiêu chí dưới đây là điều kiện hoàn thành, không phải lời xác nhận đã đạt. M0–M9 đều đã được triển khai; mức đạt của từng tiêu chí và bằng chứng nằm ở bảng nghiệm thu trong `docs/audit/20261114/05-improvement-plan.md` và các mục của `STATUS.md`.

| Mốc                       | Công việc                                                                                   | Điều kiện qua mốc                                                                           |
| ------------------------- | ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| M0 — Khởi tạo             | Kiểm tra môi trường, tạo monorepo, Compose PostgreSQL, API health, CI lint/typecheck        | Fresh clone theo README chạy được; health và CI cơ bản xanh                                 |
| M1 — Identity & lớp       | Migrations user/subject/class/membership, đăng nhập/đăng xuất, RBAC và ownership            | Integration tests quyền ba vai trò, lớp, tài khoản bị khóa đạt                              |
| M2 — Ngân hàng            | CRUD, phiên bản/snapshot, validate 4 lựa chọn/1 đúng, import preview/commit, duyệt, archive | Import CSV/JSON/JSONL; báo dòng lỗi; nhập lại không nhân bản; không tự duyệt                |
| M3 — Đề thi               | Ma trận, chọn câu, cấu hình, giao lớp, publish transaction/snapshot                         | Báo thiếu câu; không trùng; chỉ câu approved; sửa ngân hàng không đổi đề                    |
| M4 — Làm bài              | Start/resume, deadline, thứ tự cố định, save revision, giao diện thi                        | Refresh giữ thứ tự/đáp án; không rò đáp án; không tạo hai attempt khi double-click          |
| M5 — Nộp/chấm             | Lock transaction, tự hết giờ, scoring, rounding, publication gate                           | Race save/submit/timeout đạt; điểm đúng; worker khởi động lại xử lý quá hạn                 |
| M6 — Thống kê             | Dashboard, theo câu/độ khó, event log giới hạn dung lượng, review cảnh báo                  | Đếm theo ID phương án gốc; quyền xem đúng; log không tự kết tội                             |
| M7 — AI                   | Provider adapter, background job, PDF text/chunk, retrieval, validator, teacher review      | Mock contract/E2E đạt; real provider smoke test nếu có cấu hình; AI lỗi không ảnh hưởng thi |
| M8 — Sản phẩm end-to-end  | Hoàn thiện 3 giao diện, empty/error/loading states, walkthrough                             | Playwright chạy toàn luồng; trạng thái chưa lưu/hết giờ rõ; tài liệu API cập nhật           |
| M9 — Hardening & bàn giao | Load test, backup/restore, bảo mật, release docs                                            | Toàn bộ ACCEPTANCE đạt; bằng chứng/log kiểm thử và giới hạn ghi rõ                          |

## Trình tự

M0 → M1 → M2 → M3 → M4 → M5 → M6 → M7 → M8 → M9.
Frontend cần làm dần theo từng mốc, M8 là hoàn thiện và kiểm tra tích hợp.
Mỗi mốc chia task nhỏ, commit có mô tả nếu repository đã được thiết lập.

## Mục tiêu tải

Mục tiêu ban đầu: 100 thí sinh đồng thời, 40 câu/lượt, thay đổi đáp án khoảng mỗi 10 giây.
Đo riêng save p95 < 1 giây, submit p95 < 2 giây, tỷ lệ lỗi ngoài lỗi nghiệp vụ < 1%.
Ghi cấu hình máy, số lượt chạy, kết quả; đây là mục tiêu nghiệm thu đề xuất, không phải cam kết đã đo.
AI không được chạy chung trong phép đo tải thi cơ bản.
