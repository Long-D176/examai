# Khu vực Admin

> Cập nhật 21/09/2026: Admin được tạo và công bố kỳ thi `CENTRALIZED` cho một môn+học kỳ. `SYNCHRONOUS`/`ASYNCHRONOUS` chỉ là lịch thi. Quản lý đào tạo tách môn học, học kỳ, lớp hành chính, lớp học phần và đăng ký học; mọi mô tả cũ gộp các khái niệm này dưới nhãn “Lớp” không còn áp dụng.

## Trang và phạm vi

> Cập nhật 18/11/2026 (D88–D92): mỗi loại dữ liệu chỉ có một tab được sửa.

| Menu | Đường dẫn | Được sửa tại đây | Chỉ hiển thị / link |
|---|---|---|---|
| Tổng quan | `/admin/dashboard` | — | Chỉ số (bấm để mở tab tương ứng), kỳ thi 24 giờ tới, hoạt động 7 ngày |
| Tài khoản | `/admin/users` | Danh tính, khóa/mở, đặt lại mật khẩu, quyền duyệt, phân công môn, **hồ sơ SV (mã SV + lớp hành chính)** | Lớp học phần đã đăng ký/phụ trách (link sang Lớp học phần) |
| Đào tạo → Học kỳ | `/admin/semesters` | Sửa tên/ngày, xác nhận lịch; không tạo/xóa (API cũng chặn, D96) | Danh mục cố định 33 học kỳ; số lớp học phần mỗi học kỳ (link lọc sẵn) |
| Đào tạo → Môn học | `/admin/subjects` | Môn học, chủ đề (thêm/sửa/xóa) | Giảng viên được phân công (link Tài khoản), ngân hàng câu hỏi (chỉ số liệu) |
| Đào tạo → Lớp học phần | `/admin/course-sections` | Lớp học phần, giảng viên phụ trách, **đăng ký học** | — |
| Đào tạo → Lớp hành chính | `/admin/administrative-classes` | Tạo, sửa, xóa lớp | Danh sách SV của lớp (phân trang, link Tài khoản) |
| Kỳ thi | `/admin/exams` | Tạo kỳ thi tập trung, mở chi tiết, đóng/tạm dừng/mở lại/xóa | Chế độ "Đang diễn ra" (`?view=live`) thay cho Giám sát thi |
| Báo cáo kết quả | `/admin/reports` | Công bố kết quả | Thống kê, xuất CSV |
| Nhật ký hệ thống | `/admin/audit-logs` | — | Lọc server theo từ khóa, hoạt động, khoảng ngày; xem `diff` |

`/admin/live-exams` → `/admin/exams?view=live`, `/admin/academics` → `/admin/semesters` (chuyển hướng).

Chưa đưa Cấu hình vào menu vì không có cấu hình chung được backend hỗ trợ.

## Quyết định nghiệp vụ

`SubjectTopic` là danh mục cấu trúc môn học mới theo đặc tả Admin. Bảng này độc lập với câu hỏi, ma trận đề, AI và cơ chế chấm; không khôi phục cách phân loại đề theo chủ đề đã loại bỏ trước đó.

Schema lớp chưa có trạng thái lưu trữ/hiện hành nên tổng quan ghi rõ “Lớp học trong hệ thống”. Hệ thống chưa có bộ quản lý cảnh báo với thao tác đóng cảnh báo, vì vậy chỉ số lỗi lấy từ AI job và tài liệu có trạng thái FAILED và ghi đúng nhãn này. Tổng người dùng và phân bố vai trò cùng dùng tập ACTIVE; số liệu trạng thái hiện tại phân biệt rõ với hoạt động 7 ngày.

Đặt lại mật khẩu theo luồng quản trị local: nhập lại mật khẩu Admin, nhập mật khẩu mới trong ô ẩn, cập nhật Argon2 hash, thu hồi toàn bộ phiên của tài khoản đích, ghi audit chỉ với danh tính đối tượng và tên thao tác. Không trả mật khẩu/hash trong response, không ghi chúng vào audit. Endpoint giới hạn 5 lần/phút. Chưa có email reset link vì hệ thống chưa có dịch vụ email.

Khóa tài khoản qua hộp thoại xác nhận riêng; form sửa không thay trạng thái để tránh bỏ qua xác nhận. Backend tuần tự hóa thay đổi trạng thái bằng PostgreSQL advisory lock trong transaction, kiểm tra còn Admin hoạt động thay thế, thu hồi session và ghi audit atomically.

## API bổ sung

- `GET /admin/dashboard`, `GET /admin/live-exams`: chỉ ADMIN, allowlist metadata.
- `GET /users?search=&role=&status=&classId=&page=1&pageSize=10`: giới hạn 100/trang, trả `pagination`.
- `PUT /users/:id/classes`: deprecated — giao diện xếp lớp tại Lớp học phần.
- `POST /users`: nhận thêm `studentCode`, `administrativeClassId` (chỉ STUDENT).
- `GET /admin/exam-management?search=&status=DRAFT|PUBLISHED|PAUSED|CLOSED&page=&pageSize=`; `GET /admin/exams/:id/monitoring`.
- `GET /audit?search=&action=&from=YYYY-MM-DD&to=YYYY-MM-DD&page=&pageSize=` trả `items`, `actions`, `pagination`.
- `PATCH|DELETE /subjects/:id/topics/:topicId`; `GET /admin/administrative-classes/:id/students?search=&page=`.
- `POST /users/:id/reset-password`: `{ currentPassword, newPassword }`.
- `POST /subjects/:id/topics`: `{ name }`.
- `GET /subjects` bao gồm danh mục `topics`.

API `/exams` vẫn chỉ dành cho LECTURER. Admin dùng endpoint giám sát riêng.

## Chạy và kiểm tra

```powershell
pnpm db:generate
pnpm db:migrate
pnpm typecheck
pnpm test
pnpm build
docker compose up -d --build api web
pnpm exec playwright test tests/e2e/admin-api.spec.ts --workers=1 --retries=0
```

Test API dùng fixture có định danh riêng và dọn đúng fixture khi kết thúc, không seed/reset dữ liệu người dùng.
