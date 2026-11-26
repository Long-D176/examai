ALTER TABLE "Exam"
ADD COLUMN "maxAttempts" INTEGER NOT NULL DEFAULT 1;

ALTER TABLE "Attempt"
ADD COLUMN "attemptNumber" INTEGER NOT NULL DEFAULT 1;

DROP INDEX IF EXISTS "Attempt_examId_studentId_key";

CREATE UNIQUE INDEX "Attempt_examId_studentId_attemptNumber_key"
ON "Attempt"("examId", "studentId", "attemptNumber");

CREATE INDEX "Attempt_examId_studentId_status_idx"
ON "Attempt"("examId", "studentId", "status");

ALTER TABLE "Exam"
ADD CONSTRAINT "Exam_maxAttempts_check" CHECK ("maxAttempts" >= 1 AND "maxAttempts" <= 10);

ALTER TABLE "Attempt"
ADD CONSTRAINT "Attempt_attemptNumber_check" CHECK ("attemptNumber" >= 1);
