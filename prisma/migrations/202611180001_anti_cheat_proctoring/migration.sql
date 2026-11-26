-- Chống gian lận: chính sách giám sát theo kỳ thi, tín hiệu phiên trên bài làm, mức độ sự kiện, lịch sử lưu đáp án.
-- CreateEnum
CREATE TYPE "ProctoringLevel" AS ENUM ('OFF', 'BASIC', 'STRICT');

-- CreateEnum
CREATE TYPE "IntegrityReview" AS ENUM ('NONE', 'CLEARED', 'CONFIRMED');

-- AlterTable
ALTER TABLE "Attempt" ADD COLUMN     "clientInstanceId" TEXT,
ADD COLUMN     "lastHeartbeatAt" TIMESTAMP(3),
ADD COLUMN     "leaveCount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "reviewNote" TEXT,
ADD COLUMN     "reviewStatus" "IntegrityReview" NOT NULL DEFAULT 'NONE',
ADD COLUMN     "reviewedAt" TIMESTAMP(3),
ADD COLUMN     "reviewedById" UUID,
ADD COLUMN     "startIp" TEXT,
ADD COLUMN     "startUserAgent" TEXT;

-- AlterTable
ALTER TABLE "Exam" ADD COLUMN     "allowedCidrs" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "autoSubmitOnLimit" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "awayThresholdSec" INTEGER NOT NULL DEFAULT 15,
ADD COLUMN     "blockCopyPaste" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "idleNudge" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "idleThresholdSec" INTEGER NOT NULL DEFAULT 45,
ADD COLUMN     "maxTabSwitches" INTEGER,
ADD COLUMN     "proctoringLevel" "ProctoringLevel" NOT NULL DEFAULT 'BASIC',
ADD COLUMN     "requireFullscreen" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "singleDevice" BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE "ProctoringEvent" ADD COLUMN     "ip" TEXT,
ADD COLUMN     "severity" TEXT NOT NULL DEFAULT 'LOW',
ADD COLUMN     "source" TEXT NOT NULL DEFAULT 'client',
ADD COLUMN     "userAgent" TEXT;

-- CreateTable
CREATE TABLE "AttemptAnswerLog" (
    "id" UUID NOT NULL,
    "attemptId" UUID NOT NULL,
    "attemptQuestionId" UUID NOT NULL,
    "selectedExamOptionId" UUID,
    "revision" INTEGER NOT NULL,
    "savedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ip" TEXT,

    CONSTRAINT "AttemptAnswerLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AttemptAnswerLog_attemptId_savedAt_idx" ON "AttemptAnswerLog"("attemptId", "savedAt");

-- CreateIndex
CREATE INDEX "ProctoringEvent_attemptId_type_idx" ON "ProctoringEvent"("attemptId", "type");

-- AddForeignKey
ALTER TABLE "AttemptAnswerLog" ADD CONSTRAINT "AttemptAnswerLog_attemptId_fkey" FOREIGN KEY ("attemptId") REFERENCES "Attempt"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
