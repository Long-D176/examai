# Nghiệm thu refactor đào tạo và kỳ thi — 21/09/2026

## Phạm vi đã kiểm tra

- `pnpm typecheck`: toàn monorepo PASS.
- `pnpm test`: API 23, worker 3, web 5 tests PASS.
- `DATABASE_URL=…/examai_migration_test pnpm test:integration`: 9 tests PASS trên database thử nghiệm riêng.
- `pnpm test:academic`: HTTP thật qua Auth/Roles/CSRF/DTO, sau đó mở giao diện ba vai trò; 1 kịch bản xuyên suốt PASS. Cấu hình tự khởi động API:3001/web:5174 và từ chối DB không có hậu tố `_test`.

Kịch bản HTTP gồm: tạo môn/học kỳ/lớp hành chính/hồ sơ SV/lớp học phần; chặn giảng viên ghi enrollment và tạo tập trung; chặn scope của đồng nghiệp; publish; rút enrollment; start vẫn có quyền theo candidate; tự lưu; nộp; giấu điểm trước công bố; công bố kết quả và trả đúng 10 điểm. Kịch bản integration kiểm tra thêm khử trùng roster, sai học kỳ, publish đồng thời, stale reconcile, khóa roster theo giờ mở, bảo toàn lịch sử sau chuyển lớp hành chính và revision conflict.

## Bảo toàn dữ liệu thật

Hai migration mới đã chạy thử trên bản sao trước khi áp dụng database local. Sau áp dụng: users=7, attempts=2, answers=5, snapshots=19, tổng điểm=12.50; checksum snapshot `b6755ecdda4832b56d3830f64304418d` không đổi. Backup trước refactor: `backups/examai_pre_academic.dump`. Không reset DB và không chạy fixture nghiệm thu trên DB chính.

## Chưa được coi là hoàn tất

- Chưa có mapping chính thức cho term `2026`, `2026-2027/HK1` và hai đề thiếu học kỳ. 8 exam cũ đang chờ xác nhận loại. `type=null` và `mappingVerified=false` biểu diễn đúng trạng thái chưa xác nhận; không đoán dữ liệu lịch sử.
- Bộ `tests/e2e` cũ vẫn chứa fixture/API/selector từ mô hình trước. Kết quả PASS cũ trong STATUS là nhật ký lịch sử, không phải kết quả nghiệm thu bản refactor. Dùng `test:academic` để chạy kịch bản hiện hành; chưa tuyên bố bộ E2E cũ đã được đồng bộ đầy đủ.
- Đã thêm giao diện sửa học kỳ/lớp hành chính, hồ sơ sinh viên và trạng thái enrollment. Phân công lại giảng viên và mapping lịch sử còn cần hoàn thiện; chưa nghiệm thu mọi thao tác chỉnh sửa chỉ từ smoke ba vai trò.
- Chưa kiểm thử AI provider thật và tải 100 thí sinh; không thuộc bằng chứng PASS hiện tại.

## Đồng bộ vận hành

- Docker Compose đã build lại API, web, worker; PostgreSQL/API healthy, web/worker running.
- Đối chiếu sau build: 7 users, 2 attempts, 5 answers, 19 snapshots, tổng điểm 12.50 và checksum nêu trên không đổi.
- CI được bổ sung PostgreSQL riêng `examai_ci_test`, build, migrate, integration và acceptance ba vai trò. Chưa chạy workflow trên máy chủ CI; chỉ các lệnh local nêu trên có kết quả thực thi.

## ERD hiện hành

```mermaid
erDiagram
  AdministrativeClass ||--o{ StudentProfile : contains
  User ||--o| StudentProfile : has
  Subject ||--o{ CourseSection : teaches
  Semester ||--o{ CourseSection : schedules
  User ||--o{ CourseSection : lectures
  CourseSection ||--o{ Enrollment : contains
  User ||--o{ Enrollment : registers
  Exam ||--o{ ExamScope : freezes
  CourseSection ||--o{ ExamScope : included
  Exam ||--o{ ExamCandidate : admits
  User ||--o{ ExamCandidate : eligible
  ExamCandidate ||--o{ CandidateEnrollmentSource : traces
  Enrollment ||--o{ CandidateEnrollmentSource : source
  Exam ||--o{ Attempt : receives
  User ||--o{ Attempt : owns
```
