-- Rich text cho câu hỏi/phương án (HTML đã lọc ở API) và cờ giữ cố định vị trí phương án khi xáo.
-- `content` vẫn là bản chữ thuần nên tìm kiếm, so trùng, AI và báo cáo không đổi.
ALTER TABLE "Question" ADD COLUMN "contentHtml" TEXT, ADD COLUMN "explanationHtml" TEXT;
ALTER TABLE "QuestionOption" ADD COLUMN "contentHtml" TEXT, ADD COLUMN "fixedPosition" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "ExamQuestion" ADD COLUMN "contentHtml" TEXT, ADD COLUMN "explanationHtml" TEXT;
ALTER TABLE "ExamQuestionOption" ADD COLUMN "contentHtml" TEXT, ADD COLUMN "fixedPosition" BOOLEAN NOT NULL DEFAULT false;
