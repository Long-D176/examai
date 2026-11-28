# Hướng dẫn triển khai ExamAI

## Mục tiêu và phạm vi
Xây dựng sản phẩm chạy local bằng Docker Compose, có giao diện tiếng Việt cho admin, giảng viên, thí sinh; REST API; PostgreSQL; worker; AI sinh câu hỏi chờ duyệt. Backend là ưu tiên, frontend tối thiểu phải chứng minh được luồng nghiệp vụ hoàn chỉnh.

Đọc theo thứ tự:
1. README.md, STATUS.md (STATUS.md chỉ có ở máy phát triển, không có trong repo)
2. docs/PRODUCT.md
3. docs/ARCHITECTURE.md
4. docs/DATABASE.md
5. docs/API.md
6. docs/DATA_AI.md
7. docs/ACCEPTANCE.md, docs/OPERATIONS.md
8. MILESTONES.md

## Cách làm việc
- Kiểm tra repository và hướng dẫn hiện có trước khi sửa. Giữ nguyên thay đổi của người dùng.
- Thực hiện từng milestone với mã chạy được; không chỉ tạo skeleton hoặc tài liệu.
- Không tự mở rộng sang webcam, chấm tự luận, nhiều đáp án đúng, nhiều lượt thi, thanh toán hoặc LMS.
- Chi tiết nhỏ chưa quy định: tự chọn, ghi lý do vào docs/DECISIONS.md. Nếu xung đột nghiệp vụ ảnh hưởng điểm/quyền truy cập, nêu rõ để người dùng quyết định.
- Sau mỗi milestone: chạy kiểm thử phù hợp, ghi lệnh và kết quả vào STATUS.md. Không đánh dấu đạt chỉ vì code đã viết.
- Không tự deploy công khai, mua dịch vụ, tạo tài khoản, gửi dữ liệu học liệu lên nhà cung cấp hoặc chạy fine-tuning có phí. Local Docker và kiểm thử mock nằm trong phạm vi.
- AI không khả dụng không được làm gián đoạn thi. Mock chỉ dùng test/demo có nhãn rõ; không báo mock là model thật.
- Không lưu bí mật trong git hoặc log. Không log JWT, mật khẩu, đáp án chưa công bố hay nguyên văn học liệu nhạy cảm.
- Không gửi đáp án đúng, lời giải, context hoặc seed xáo trộn trong API bài thi.
- Mọi quyền và hạn nộp do server thực thi. Không dựa vào UI để bảo vệ dữ liệu.

## Kết quả bắt buộc
- Source code, migrations, seed dữ liệu demo tổng hợp, .env.example, Docker Compose.
- OpenAPI, test backend, test end-to-end ba vai trò, CI.
- Import bộ dữ liệu kèm báo lỗi; không tự approve dữ liệu.
- Giao diện thi, tự lưu, nộp bài, chấm điểm, thống kê và duyệt câu AI.
- Hướng dẫn chạy, sao lưu/khôi phục, báo cáo kiểm thử và giới hạn còn lại.
- Một walkthrough đã chạy: admin tạo lớp → giảng viên duyệt câu/tạo đề → thí sinh thi → chấm → công bố kết quả.

## Quy tắc dữ liệu
Không sửa trực tiếp data/mcq_unified.*. Đây là input tham chiếu. Mọi dữ liệu chuẩn hóa thêm, lỗi, xung đột và bản xuất lưu vào thư mục riêng. Theo dõi nguồn, giấy phép, external_id; không phân phối dữ liệu ra ngoài nếu chưa kiểm tra quyền. JSONL hiện tại là bản ghi câu hỏi, không phải chat training dataset đã sẵn sàng fine-tune.

## Mô hình đào tạo hiện hành
Kỹ thuật viên (`TECHNICIAN`, vai trò admin cũ) quản lý học kỳ, lớp học phần và đăng ký học (lớp hành chính đã gỡ — docs/DECISIONS.md); Kỹ thuật viên được tổ chức kỳ thi `CENTRALIZED`. Giảng viên chỉ tạo kỳ thi `CLASS_BASED` cho lớp học phần mình trực tiếp phụ trách. `SYNCHRONOUS`/`ASYNCHRONOUS` là lịch thi, không phải loại kỳ thi. Quyền thi dựa trên `ExamCandidate` được chốt khi công bố, không suy từ đăng ký học hiện tại.

Tách vai trò theo `docs/ROLE_SPLIT_PLAN.md`: Admin mới là `OWNER`, chỉ dùng site riêng `apps/owner` (`admin.<domain>`, API `/api/v1/owner/*`), TOTP bắt buộc. Không bao giờ thêm `OWNER` vào `@Roles(...)` của route app (test `owner-boundary.spec.ts` chặn). Trạng thái kiểm chứng: `docs/role-split/REPORT.md`; deploy theo `docs/ROLE_SPLIT_RUNBOOK.md` (cần `OWNER_DOMAIN`, `OWNER_TOTP_KEY` trên server trước khi push).
