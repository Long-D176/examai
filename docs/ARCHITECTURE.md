# Kiến trúc đề xuất

## Stack chốt để bắt đầu
TypeScript; NestJS REST API; React + Vite frontend tiếng Việt; PostgreSQL + Prisma; worker Node trong cùng monorepo; pnpm.
Validation dùng DTO/schema nhất quán; Vitest/Jest phù hợp framework; Playwright E2E; k6 tải.
Dùng phiên đăng nhập opaque token trong cookie HttpOnly, Secure ở production, SameSite=Lax; token hash lưu DB.
Mutation chống CSRF, CORS allowlist; mật khẩu hash bằng thư viện chuyên dụng hiện hành. Không tự viết crypto.
Không cần Redis/WebSocket trong v1. Tự lưu qua HTTP, trạng thái job/dashboard polling; PostgreSQL là nguồn dữ liệu chuẩn.
Agent kiểm tra tài liệu chính thức cho version tương thích tại lúc triển khai, pin lockfile và ghi phiên bản.

## Cấu trúc
apps/api/src/modules/{auth,users,academics,questions,imports,exams,attempts,grading,reports,ai,audit}
apps/web/src/{api.ts,types.ts,format.ts,hooks.ts,ui.tsx,Shell.tsx,pages/{Login,account},pages/lecturer/*,pages/student/*,Admin*}
apps/worker/src/
packages/contracts/
prisma/
tests/{integration,e2e,load}/
data/ (input)
docs/
compose.yaml
.env.example

## Tác vụ nền
Worker quét attempt quá hạn theo index(status,deadline_at), xử lý transaction idempotent.
API get/save/submit cũng kiểm tra deadline và finalize nếu cần, không đợi worker.
AI/import job trong PostgreSQL với lease/retry hữu hạn; SKIP LOCKED khi claim job, backoff và recover sau worker chết.
Không gọi model trong request làm bài hoặc transaction database.

## Transaction bắt buộc
- Publish snapshot và status atomic.
- Start: unique(exam_id,student_id); race trả lại attempt có sẵn.
- Save/submit/timeout: cùng khóa hàng attempt; kiểm tra thời gian sau khi lấy khóa bằng giờ DB hiện tại; sau đó kiểm tra trạng thái.
- Save dùng revision tăng đơn điệu cho từng câu; retry cùng revision/cùng payload trả ack, cùng revision/khác payload trả 409, revision cũ trả 409.
- Submit/timeout chỉ finalize một lần; retry trả kết quả trạng thái, không tiết lộ điểm chưa công bố.
- Chấm điểm thuần xác định theo snapshot, không gọi AI.

## DTO và bảo mật
DTO student phải được xây bằng allowlist, không serialize entity thô.
Không để context/answer/is_correct/explanation lọt vào nested options, lỗi, export hoặc log.
File upload giới hạn kiểu/kích thước/số dòng; preview trong vùng riêng; import commit kiểm tra ownership.
Giới hạn login, import, AI, event ingestion. Cookies CSRF, authorization theo object ở mọi route.

