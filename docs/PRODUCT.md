# Đặc tả nghiệp vụ v1

## Vai trò

Admin quản lý tài khoản, lớp hành chính, học kỳ, lớp học phần, phân công môn và tổ chức kỳ thi tập trung.
Giảng viên quản lý câu thuộc sở hữu, dùng chung câu đã duyệt trong các môn được phân công và tạo kỳ thi theo lớp học phần mình trực tiếp phụ trách.
Quyền duyệt câu hỏi là quyền riêng do admin cấp; người duyệt chỉ xử lý câu chờ duyệt thuộc các môn mình được phân công.
Thí sinh xem kỳ thi khi có `ExamCandidate(ELIGIBLE)` đã chốt và luôn xem được lịch sử bài làm của chính mình, không phụ thuộc đăng ký học hiện tại.
Admin không mặc định nhận đáp án đề thi hoặc nội dung bài làm chỉ vì có quyền quản trị hệ thống.

## Câu hỏi

Single-choice, 4 phương án không trống và không trùng sau NFC/trim/casefold; đúng 1 phương án.
DRAFT → PENDING → APPROVED; có thể từ chối về DRAFT với lý do hoặc ARCHIVED.
Trước duyệt phải có môn hợp lệ và độ khó Dễ/Trung bình/Khó. Câu import có thể tạm ở mức UNKNOWN nhưng không được duyệt cho đến khi giảng viên phân loại.
Thay đổi nội dung/đáp án/nhãn của câu APPROVED trả về PENDING, tăng version.
Không xóa câu đã tham chiếu; archive. Explanation có thể trống; context tách khỏi explanation.

## Đề/kỳ thi

Một exam chứa một tập câu cố định. Giảng viên/Admin chọn thủ công hoặc theo các ô difficulty+count+weight.
Một câu không được chọn hai lần; tổng số câu > 0, trọng số > 0. Tính khả thi ma trận trước khi chọn, báo thiếu cụ thể; không âm thầm đổi độ khó.
DRAFT → PUBLISHED → CLOSED. Khi publish tạo snapshot toàn bộ nội dung, options, correct option, trọng số, source/version và độ khó.
Không sửa snapshot/thang điểm/lịch sau publish; tạo exam mới nếu cần. Admin được đóng/xóa mọi kỳ thi; giảng viên được đóng kỳ thi ASYNCHRONOUS do mình tạo. Quy tắc đóng sớm và xóa theo `EXAM_LIFECYCLE.md`.
Mỗi exam có `type`: `CENTRALIZED` do Admin tạo cho toàn bộ lớp học phần của môn+học kỳ, hoặc `CLASS_BASED` do giảng viên tạo cho các lớp học phần mình phụ trách. Khi công bố, hệ thống chốt scope, snapshot câu hỏi và danh sách `ExamCandidate` phân biệt từ đăng ký `ENROLLED`; thay đổi đăng ký sau đó không tự đổi quyền thi.
`mode` chỉ mô tả lịch thi:

- `SYNCHRONOUS`: mọi thí sinh dùng chung cửa sổ; `duration_seconds = closes_at - opens_at`, attempt kết thúc tại `closes_at`. `CLASS_BASED` vẫn được phép dùng lịch này.
- `ASYNCHRONOUS`: mỗi lượt có `deadline_at = started_at + duration_seconds`; chỉ cho bắt đầu khi trước giờ đóng còn đủ trọn thời lượng làm bài.
  Kỳ thi tập trung có đúng một lượt. Kỳ thi bất đồng bộ cho phép người tạo cấu hình `max_attempts` là số nguyên dương; sau khi nộp, sinh viên được bắt đầu lượt tiếp theo nếu còn lượt và còn đủ thời lượng trước giờ đóng. Mỗi lượt có thứ tự `attempt_number` riêng và có thể resume đến deadline của lượt đó.
  Trong lúc làm bài, client định kỳ cộng dồn số giây đang xem từng câu; server chỉ nhận dữ liệu cho attempt đang hoạt động và đúng chủ sở hữu. Đây là số liệu quan sát học tập, không dùng làm tín hiệu gian lận.

## Thi và kết quả

Xáo trộn một lần, lưu order; xáo trộn options có thể tắt cho câu có tham chiếu vị trí như “A và B”.
Server dùng UTC, UI hiển thị Asia/Ho_Chi_Minh. Hạn đến khi now >= deadline.
Student được đổi đáp án, bỏ chọn, đánh dấu xem lại trước deadline. UI hiện lưu thành công chỉ sau ack.
Mất mạng: chỉ dữ liệu server đã xác nhận được bảo đảm; pending local không tính là đã nộp và không nhận sau deadline. Đồng hồ không dừng.
IN_PROGRESS → SUBMITTED hoặc AUTO_SUBMITTED; chuyển trạng thái và chấm trong một transaction.
Điểm = 10 \* tổng trọng số câu đúng / tổng trọng số; round half-up 2 chữ số ở cuối bằng decimal. Sai/bỏ trống = 0.
Giảng viên công bố sau closes_at, chọn show_score/show_answers/show_explanations. Trước công bố chỉ trả trạng thái đã nộp.
Không sửa điểm thủ công trong v1. Sự cố đáp án xử lý theo quyết định nghiệp vụ bổ sung có audit, không sửa trực tiếp DB.

## Màn hình tối thiểu

Admin: đăng nhập, tài khoản, môn học, lớp/thành viên/phân công, audit.
Giảng viên: ngân hàng/import/review, tạo đề/ma trận, danh sách kỳ thi, điểm/thống kê, AI jobs/câu nháp.
Thí sinh: danh sách kỳ thi, hướng dẫn, bắt đầu/resume, làm bài, xác nhận nộp, kết quả.
Mọi màn hình có trạng thái chờ, lỗi, dữ liệu rỗng và quyền truy cập.

## Ngoài phạm vi

Nhiều đáp án đúng, tự luận, adaptive testing, thi lại, webcam/khuôn mặt, kết luận gian lận tự động, LMS, thanh toán, fine-tune Qwen bắt buộc.
