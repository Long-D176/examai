# Migration mô hình đào tạo và kỳ thi

## Nguyên tắc

Migration `202609210002_academic_exam_model` giữ nguyên các bảng vật lý `Class`, `ClassMember`, `ExamAssignment` và mọi UUID/FK hiện có; Prisma ánh xạ chúng thành `CourseSection`, `Enrollment`, `ExamScope`. Migration không xóa hoặc cập nhật `Attempt`, `AttemptAnswer`, điểm hay snapshot câu hỏi.

Migration hiệu chỉnh `202609210003_preserve_unresolved_mapping` giữ `type = null` cho exam lịch sử đang chờ kiểm duyệt; không suy loại kỳ thi từ `mode`. Exam chỉ được gắn học kỳ kỹ thuật khi toàn bộ scope cũ thuộc đúng một giá trị term. Các trường hợp chưa xác định nằm trong `_AcademicMigrationReport` và không thể publish trước khi được xử lý. Migration đã apply không bị sửa lại.

Term cũ có Semester placeholder mã `LEGACY-*`, lịch 1900–2100 và `mappingVerified=false`. API chặn tạo/công bố đề mới trên học kỳ chưa xác nhận. Các ngày placeholder không phải lịch chính thức. StudentProfile được backfill với mã sinh viên và lớp hành chính null; không bịa dữ liệu chính thức.

Candidate lịch sử gồm mọi sinh viên đã có attempt và, với exam đã công bố, roster `ENROLLED` quan sát được tại thời điểm migration. Phần thứ hai không được tuyên bố là roster quá khứ chính xác nếu hệ thống cũ không có audit membership.

## Quy trình áp dụng

1. Sao lưu: `docker exec <db-container> pg_dump -U examai -d examai -Fc -f /tmp/examai_pre_academic.dump`.
   Bản backup trước refactor đã được sao chép ra `backups/examai_pre_academic.dump` ngoài container.
2. Tạo database thử nghiệm riêng, restore bản dump và đặt `DATABASE_URL` trỏ vào bản sao.
3. Chạy `pnpm db:migrate`, `pnpm db:academic-report`, `pnpm test`, `pnpm test:integration`.
4. So sánh trước/sau: users, attempts, answers, số attempt có điểm, tổng điểm, số snapshot và checksum snapshot.
5. Kiểm duyệt `_AcademicMigrationReport`, sửa mapping học kỳ/loại exam còn mơ hồ bằng quyết định có audit.
6. Chỉ sau đó chạy `pnpm db:migrate` trên database đích; không dùng `migrate reset`.

## Rollback

Không rollback bằng cách xóa cột/bảng vì sẽ làm mất audit và candidate đã chốt. Nếu migration chưa phục vụ traffic, dừng API/worker, tạo database mới từ `/tmp/examai_pre_academic.dump`, đổi `DATABASE_URL`, kiểm tra checksum rồi mới mở dịch vụ. Nếu đã có dữ liệu mới, thực hiện forward-fix; không restore đè vì sẽ mất thay đổi sau migration.

## Kết quả rehearsal 21/09/2026

Database bản sao `examai_migration_test`: users 7→7; attempts 2→2; answers 5→5; scored attempts 2→2; tổng điểm 12.50→12.50; snapshots 19→19; checksum `b6755ecdda4832b56d3830f64304418d` không đổi. Backfill tạo 6 candidates, 0 cặp exam/student trùng. Báo cáo còn 2 exam chưa xác định học kỳ và 8 đề xuất loại exam cần kiểm duyệt.
