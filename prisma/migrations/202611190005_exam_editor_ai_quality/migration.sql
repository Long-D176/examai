-- Soạn đề kết hợp: câu giảng viên chọn tay được ghim, lần "chọn tự động phần còn lại" giữ nguyên câu ghim.
ALTER TABLE "ExamSelection" ADD COLUMN "pinned" BOOLEAN NOT NULL DEFAULT false;

-- Chế độ sinh câu AI: THOROUGH (mặc định, kiểm từng phương án sai) hoặc FAST (chỉ tự kiểm đáp án, ít lượt thử hơn).
ALTER TABLE "AiGenerationJob" ADD COLUMN "quality" TEXT NOT NULL DEFAULT 'THOROUGH';
