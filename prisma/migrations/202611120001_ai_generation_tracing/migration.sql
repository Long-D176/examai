-- Ghi vết provider thật: token, thống kê job, vị trí câu (chống sinh trùng khi job bị nhận lại).
ALTER TABLE "AiGenerationJob" ADD COLUMN "promptTokens" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "AiGenerationJob" ADD COLUMN "completionTokens" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "AiGenerationJob" ADD COLUMN "stats" JSONB;
ALTER TABLE "AiGeneratedCandidate" ADD COLUMN "slot" INTEGER;
ALTER TABLE "AiGeneratedCandidate" ADD COLUMN "generationMeta" JSONB;
CREATE UNIQUE INDEX "AiGeneratedCandidate_jobId_slot_key" ON "AiGeneratedCandidate"("jobId", "slot");
