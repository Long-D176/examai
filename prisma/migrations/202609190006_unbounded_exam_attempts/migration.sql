ALTER TABLE "Exam" DROP CONSTRAINT IF EXISTS "Exam_maxAttempts_check";

ALTER TABLE "Exam"
ADD CONSTRAINT "Exam_maxAttempts_check" CHECK ("maxAttempts" >= 1);
