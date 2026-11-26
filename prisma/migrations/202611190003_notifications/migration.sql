-- Thông báo trong ứng dụng (chuông) cho sinh viên và giảng viên.
CREATE TYPE "NotificationType" AS ENUM ('EXAM_PUBLISHED', 'EXAM_REMINDER', 'EXAM_ADMISSION_PAUSED', 'EXAM_ADMISSION_RESUMED', 'EXAM_CLOSED', 'ATTEMPT_RECORDED', 'RESULTS_PUBLISHED', 'PAPER_ASSIGNED', 'PAPER_UNASSIGNED', 'CANDIDATE_REVOKED', 'CANDIDATE_RESTORED', 'QUESTION_REVIEW_REQUESTED', 'QUESTION_APPROVED', 'QUESTION_REJECTED', 'AI_JOB_FINISHED');

CREATE TABLE "Notification" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "type" "NotificationType" NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "link" TEXT,
    "examId" UUID,
    "dedupeKey" TEXT NOT NULL,
    "readAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Notification_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Notification_userId_dedupeKey_key" ON "Notification"("userId", "dedupeKey");
CREATE INDEX "Notification_userId_createdAt_id_idx" ON "Notification"("userId", "createdAt", "id");
CREATE INDEX "Notification_userId_readAt_idx" ON "Notification"("userId", "readAt");
CREATE INDEX "Notification_examId_idx" ON "Notification"("examId");

ALTER TABLE "Notification" ADD CONSTRAINT "Notification_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_examId_fkey" FOREIGN KEY ("examId") REFERENCES "Exam"("id") ON DELETE CASCADE ON UPDATE CASCADE;
