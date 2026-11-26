-- Kỳ thi tập trung: Admin tạo kỳ thi, giao một giảng viên dạy lớp học phần của môn ra đề và công bố.
ALTER TABLE "Exam" ADD COLUMN "authorId" UUID;
ALTER TABLE "Exam" ADD CONSTRAINT "Exam_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "Exam_authorId_status_idx" ON "Exam"("authorId", "status");
