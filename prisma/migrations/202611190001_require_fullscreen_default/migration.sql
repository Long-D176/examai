-- Bắt buộc toàn màn hình mặc định: thoát toàn màn hình (để mở ứng dụng khác, chia đôi màn hình) bị ghi nhận và đề bị che.
ALTER TABLE "Exam" ALTER COLUMN "requireFullscreen" SET DEFAULT true;
-- Áp cho các kỳ thi chưa đóng đang bật giám sát; kỳ thi đã đóng giữ nguyên cấu hình lúc thi.
UPDATE "Exam" SET "requireFullscreen" = true WHERE "status" <> 'CLOSED' AND "proctoringLevel" <> 'OFF';
