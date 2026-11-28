-- Gỡ lớp hành chính: không tham gia quyền thi, điểm hay phân quyền (xem docs/DECISIONS.md).
-- Không đảo ngược được: xuất danh sách mã SV → mã lớp trước khi deploy nếu cần lưu.
ALTER TABLE "StudentProfile" DROP CONSTRAINT IF EXISTS "StudentProfile_administrativeClassId_fkey";
DROP INDEX IF EXISTS "StudentProfile_administrativeClassId_idx";
ALTER TABLE "StudentProfile" DROP COLUMN IF EXISTS "administrativeClassId";
DROP TABLE IF EXISTS "AdministrativeClass";
