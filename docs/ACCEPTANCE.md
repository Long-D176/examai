# Tiêu chí nghiệm thu

## Backend integration (PostgreSQL thật trong test)
- Admin/lecturer/student và tài khoản bị khóa; truy cập chéo user/class/exam/attempt bị chặn.
- CSV/JSON/JSONL import cho kết quả tương đương, xử lý BOM/tiếng Việt; invalid_answer, empty_option, duplicate_options có lỗi dòng.
- Import cùng nguồn/id không tạo trùng; input không tự chuyển APPROVED.
- Ma trận thiếu câu trả lỗi xác định; không chọn câu PENDING hoặc UNKNOWN cho ô difficulty xác định.
- Publish snapshot: sửa/archived question sau đó không thay nội dung/điểm đề đã công bố.
- Double start tạo một attempt; refresh giữ order; labels đảo nhưng chấm theo option ID đúng.
- Save cũ không đè save mới; option của câu khác bị chặn.
- Race save/submit/timeout được test với request đồng thời, kết quả nhất quán.
- Deadline dùng server; câu trả lời sau hạn không được nhận; worker chết rồi restart vẫn finalize quá hạn.
- Repeat submit không đổi điểm; bài sai/bỏ trống 0; weighted scoring và half-up boundary đúng.
- Trước công bố không lộ điểm/answer/context/explanation qua mọi student endpoint kể cả lỗi.
- Thống kê gộp theo snapshot option ID, không theo A/B/C/D đã shuffle.
- Event cap/dedup, lecturer xem đúng phạm vi, không tự fail thí sinh.
- AI mock success/timeout/malformed/duplicate options; không ảnh hưởng API thi; accept chỉ tạo PENDING.

## UI E2E
Tài khoản demo do seed tạo: admin tạo môn/lớp/thành viên → lecturer tạo và duyệt câu → tạo/publish exam → student start/save/refresh/submit → lecturer thống kê/công bố → student xem kết quả.
Test keyboard navigation và trạng thái lưu pending/success/fail. Dùng clock/test fixtures để test lịch, không sửa clock production.
Không dùng dữ liệu dataset chưa duyệt để giả làm GOLD trong demo; seed câu tổng hợp riêng được gắn nhãn demo.

## Performance và vận hành
Đạt mục tiêu tải trong MILESTONES hoặc ghi rõ thất bại và cải thiện; không báo đạt khi chưa đo.
Backup/restore vào DB tạm, so counts và các quan hệ bài thi/điểm.
Fresh setup bằng hướng dẫn; migrations chạy trên DB rỗng; restart không mất bài làm.
Dependency/secret scan, input limits, CSRF/cookie/CORS và object access test.
Ghi kết quả ở docs/TEST_REPORT.md (agent tạo khi chạy), gồm ngày, commit, môi trường, commands, pass/fail và giới hạn.

