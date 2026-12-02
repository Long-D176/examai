ALTER TABLE "Exam" ADD COLUMN "questionsPerAttempt" INTEGER;

ALTER TABLE "Exam" ADD CONSTRAINT "Exam_questionsPerAttempt_positive"
CHECK ("questionsPerAttempt" IS NULL OR "questionsPerAttempt" >= 1);
