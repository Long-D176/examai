-- Topic is intentionally removed from the product. Existing draft matrices are
-- cleared because merging topic-specific rules could silently change weights.
DELETE FROM "ExamRule";

ALTER TABLE "Question" DROP CONSTRAINT "Question_topicId_fkey";
ALTER TABLE "ExamRule" DROP CONSTRAINT "ExamRule_topicId_fkey";

DROP INDEX "Question_subjectId_topicId_difficulty_status_idx";
DROP INDEX "ExamRule_examId_topicId_difficulty_key";

ALTER TABLE "Question" DROP COLUMN "topicId";
ALTER TABLE "ExamRule" DROP COLUMN "topicId";
ALTER TABLE "ExamQuestion" DROP COLUMN "topicSnapshot";
ALTER TABLE "AiGenerationJob" DROP COLUMN "requestedTopicId";

DROP TABLE "Topic";

CREATE INDEX "Question_subjectId_difficulty_status_idx"
ON "Question"("subjectId", "difficulty", "status");

CREATE UNIQUE INDEX "ExamRule_examId_difficulty_key"
ON "ExamRule"("examId", "difficulty");
