-- Cờ rà soát AI cho câu hỏi (chỉ là cảnh báo cho người duyệt; không đổi nội dung/trạng thái).
ALTER TABLE "Question" ADD COLUMN "aiAudit" JSONB;
