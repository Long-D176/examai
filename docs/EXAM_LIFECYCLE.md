# Đóng, tạm dừng và xóa kỳ thi

## Quyền và cách dùng

Admin: vào **Kỳ thi đang diễn ra → Quản lý tất cả kỳ thi**, tích checkbox trong bảng. Có thể thao tác cả kỳ thi của giảng viên; không cấp thêm quyền xem đáp án của họ.

Giảng viên: tích checkbox kỳ thi dài hạn (`ASYNCHRONOUS`) trong danh sách kỳ thi do mình tạo, hoặc trong trang chi tiết. Không được xóa, đóng kỳ thi đồng thời hoặc thao tác kỳ thi của người khác.

Bảng có tìm kiếm, lọc trạng thái, phân trang 10 dòng và checkbox chọn tất cả trên trang hiện tại (hiển thị chọn một phần). Đổi bộ lọc bỏ lựa chọn để tránh xử lý kỳ đang bị ẩn. Thanh thao tác hiển thị tổng số kỳ đã chọn; hộp thoại liệt kê chính xác các kỳ sẽ xử lý, chọn một cách đóng bằng radio. Xóa một kỳ yêu cầu nhập tên; xóa nhiều kỳ yêu cầu nhập `XÓA N KỲ THI` và tích xác nhận hiểu việc mất bài/điểm. Mỗi kỳ vẫn được API kiểm quyền/xác nhận và xử lý trong transaction riêng. Giao diện báo kết quả từng kỳ; kỳ lỗi được giữ lựa chọn để kiểm tra/thử lại, không tự động retry thao tác phá hủy.

Mọi thao tác cần lý do và xác nhận. API kiểm tra phiên, role, ownership và CSRF.

| Lựa chọn | Lượt mới | Bài đang làm | Mở lại |
| --- | --- | --- | --- |
| Đóng nhận lượt mới (`DRAIN`) | Chặn | Tiếp tục đến deadline cũ | Không |
| Đóng ngay (`FORCE`) | Chặn | Tự nộp, chấm câu trả lời đã lưu | Không |
| Tạm dừng cho vào thi (`PAUSE`) | Chặn | Tiếp tục đến deadline cũ | Có, trước giờ đóng gốc |
| Đóng băng (`FREEZE`) | Chặn | Khóa: không lưu/nộp được (HTTP 423 `EXAM_FROZEN`), đồng hồ dừng | Có: `UNFREEZE` |

`RESUME` chỉ mở lại kỳ đang tạm dừng. Không gia hạn lịch hay deadline. Có thể dùng FORCE sau DRAIN để kết thúc bài còn đang làm. Kỳ nháp chưa công bố không có thao tác đóng/tạm dừng.

**Tạm dừng kỳ thi** (2026-11-19; trong code gọi là freeze/đóng băng — `FREEZE`, `frozenAt`, `EXAM_FROZEN`; giao diện gọi là "Tạm dừng kỳ thi", khác "Tạm dừng cho vào thi" = `PAUSE` chỉ chặn người chưa vào): `FREEZE` ghi `Exam.frozenAt` bằng đồng hồ DB. Trong lúc tạm dừng, kỳ thi được coi là còn mở dù giờ đóng cũ đã qua; worker không tự nộp bài của kỳ đó; giám sát không ghi `HEARTBEAT_GAP`/rời bài. `UNFREEZE` tính `d = ceil(now − frozenAt)` giây và trong cùng transaction cộng `d` vào `deadlineAt` mọi bài `IN_PROGRESS`, vào `closesAt` của kỳ và vào `frozenSecondsTotal` (kỳ + bài). Khi đang tạm dừng: PAUSE/RESUME/DRAIN/FREEZE trả 409; FORCE được phép (nộp hộ, đóng kỳ, xóa `frozenAt`); DELETE bị chặn vì kỳ còn mở. Thí sinh trong phòng thi poll `GET /attempts/:id/state` mỗi 5 giây và thấy hộp "Kỳ thi đang tạm dừng"; khi tiếp tục nhận toast số thời gian được cộng. Thông báo chuông `EXAM_FROZEN`/`EXAM_UNFROZEN`. Mỗi nút thao tác có tooltip cơ chế (rê chuột hoặc focus bằng bàn phím, Esc để tắt): `ACTION_HINT` trong `apps/web/src/ExamLifecycle.tsx`, component `apps/web/src/Hint.tsx`.

Đóng ngay không tự công bố điểm/đáp án. Chủ sở hữu công bố riêng; hệ thống chặn công bố khi còn bài IN_PROGRESS.

## Xóa vĩnh viễn

Chỉ Admin. Phải nhập đúng tên kỳ thi, lý do, rồi xác nhận cảnh báo. Xóa trong một transaction: sự kiện thi, đáp án đã lưu, thứ tự xáo trộn, câu trong bài làm, lượt thi/điểm, nguồn candidate, roster, snapshot câu/options, lựa chọn câu, ma trận, scope và kỳ thi. Không xóa câu gốc trong ngân hàng, tài khoản, học kỳ, lớp hoặc enrollment dùng chung. Nhật ký bảo mật của thao tác được giữ (không lưu nội dung bài/đáp án).

Không có nút hoàn tác. Chỉ có thể khôi phục bằng backup phù hợp. Việc triển khai chức năng không tự xóa kỳ thi hiện có.

## API

- `POST /api/v1/exams/:id/lifecycle`: `{ action: DRAIN | FORCE | PAUSE | RESUME | FREEZE | UNFREEZE, reason }`. UNFREEZE trả thêm `extendedSeconds`, `extendedAttempts`.
- `GET /api/v1/attempts/:id/state` (thí sinh): `status`, `frozen`, `frozen_at`, `frozen_seconds_total`, `deadline_at`, `server_time`. Heartbeat trả thêm `frozen`. Start/save/time/submit khi kỳ đang tạm dừng: HTTP 423 `{ code: 'EXAM_FROZEN' }`.
- `DELETE /api/v1/exams/:id`: `{ reason, confirmation: <tên chính xác> }`.
- `GET /api/v1/admin/exam-management`: metadata quản lý toàn bộ kỳ thi, không chứa câu/đáp án.

Migration `202609210004_exam_lifecycle` chỉ thêm `admissionPaused=false`. Migration `202611190004_exam_freeze` thêm `Exam.frozenAt`, `Exam.frozenSecondsTotal`, `Attempt.frozenSecondsTotal` và hai giá trị `NotificationType`. Lịch gốc được giữ nguyên. DRAIN/FORCE dùng status CLOSED.

Publish, start và lifecycle dùng cùng advisory lock theo exam ID. FORCE/DELETE khóa từng attempt trước xử lý, đồng bộ với autosave/submit/worker. Xóa thất bại rollback cả transaction; không để kỳ thi bị xóa một phần.

## Kiểm thử 21/09/2026

- Typecheck và unit tests PASS.
- Integration trên `examai_migration_test`: phân quyền, pause/resume, resume bài đang làm sau DRAIN, FORCE chấm 10 điểm từ đáp án đã lưu, gọi FORCE lặp không chấm lại, xóa kỳ có bài làm/điểm và giữ ngân hàng + audit.
- HTTP/Playwright: chặn sinh viên/giảng viên xóa, CSRF, xác nhận sai tên; Admin thao tác kỳ khác chủ sở hữu; xóa bằng giao diện và xác minh DB.
- Ảnh: `screenshots/exam-delete-confirmation.png`.
- Backup local trước migration: `backups/examai_before_lifecycle_20260921.dump`. Không thực hiện đóng/xóa kỳ thi hiện có để kiểm thử.
