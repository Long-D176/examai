-- Đóng băng kỳ thi: frozenAt khác null = đang đóng băng; frozenSecondsTotal = tổng giây đã bù khi tiếp tục.
-- Chỉ chứa thay đổi cho tính năng này (không gộp drift schema khác).
ALTER TYPE "NotificationType" ADD VALUE 'EXAM_FROZEN';
ALTER TYPE "NotificationType" ADD VALUE 'EXAM_UNFROZEN';

ALTER TABLE "Exam" ADD COLUMN "frozenAt" TIMESTAMP(3),
ADD COLUMN "frozenSecondsTotal" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "Attempt" ADD COLUMN "frozenSecondsTotal" INTEGER NOT NULL DEFAULT 0;
