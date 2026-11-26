-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "public"."Role" AS ENUM ('ADMIN', 'LECTURER', 'STUDENT');

-- CreateEnum
CREATE TYPE "public"."UserStatus" AS ENUM ('ACTIVE', 'LOCKED');

-- CreateEnum
CREATE TYPE "public"."QuestionStatus" AS ENUM ('DRAFT', 'PENDING', 'APPROVED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "public"."Difficulty" AS ENUM ('UNKNOWN', 'EASY', 'MEDIUM', 'HARD');

-- CreateEnum
CREATE TYPE "public"."ExamStatus" AS ENUM ('DRAFT', 'PUBLISHED', 'CLOSED');

-- CreateEnum
CREATE TYPE "public"."AttemptStatus" AS ENUM ('IN_PROGRESS', 'SUBMITTED', 'AUTO_SUBMITTED');

-- CreateEnum
CREATE TYPE "public"."JobStatus" AS ENUM ('PENDING', 'RUNNING', 'SUCCEEDED', 'FAILED');

-- CreateEnum
CREATE TYPE "public"."CandidateStatus" AS ENUM ('DRAFT', 'ACCEPTED', 'REJECTED');

-- CreateEnum
CREATE TYPE "public"."ImportStatus" AS ENUM ('PREVIEWED', 'COMMITTED', 'FAILED');

-- CreateEnum
CREATE TYPE "public"."DocumentStatus" AS ENUM ('PENDING', 'READY', 'NEEDS_OCR', 'FAILED');

-- CreateTable
CREATE TABLE "public"."User" (
    "id" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "displayName" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "role" "public"."Role" NOT NULL,
    "status" "public"."UserStatus" NOT NULL DEFAULT 'ACTIVE',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."Session" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Session_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."Subject" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Subject_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."Topic" (
    "id" UUID NOT NULL,
    "subjectId" UUID NOT NULL,
    "name" TEXT NOT NULL,

    CONSTRAINT "Topic_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."Class" (
    "id" UUID NOT NULL,
    "subjectId" UUID NOT NULL,
    "lecturerId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "term" TEXT NOT NULL,

    CONSTRAINT "Class_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."ClassMember" (
    "classId" UUID NOT NULL,
    "studentId" UUID NOT NULL,
    "joinedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ClassMember_pkey" PRIMARY KEY ("classId","studentId")
);

-- CreateTable
CREATE TABLE "public"."Question" (
    "id" UUID NOT NULL,
    "ownerId" UUID NOT NULL,
    "subjectId" UUID NOT NULL,
    "topicId" UUID NOT NULL,
    "content" TEXT NOT NULL,
    "explanation" TEXT,
    "context" TEXT,
    "difficulty" "public"."Difficulty" NOT NULL DEFAULT 'UNKNOWN',
    "bloomLevel" TEXT,
    "status" "public"."QuestionStatus" NOT NULL DEFAULT 'DRAFT',
    "version" INTEGER NOT NULL DEFAULT 1,
    "source" TEXT NOT NULL,
    "sourceType" TEXT,
    "license" TEXT,
    "externalId" TEXT,
    "reviewedById" UUID,
    "reviewedAt" TIMESTAMP(3),
    "reviewComment" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Question_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."QuestionOption" (
    "id" UUID NOT NULL,
    "questionId" UUID NOT NULL,
    "content" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "isCorrect" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "QuestionOption_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."ImportBatch" (
    "id" UUID NOT NULL,
    "ownerId" UUID NOT NULL,
    "status" "public"."ImportStatus" NOT NULL DEFAULT 'PREVIEWED',
    "inputHash" TEXT NOT NULL,
    "filePath" TEXT NOT NULL,
    "totalCount" INTEGER NOT NULL,
    "validCount" INTEGER NOT NULL,
    "errorCount" INTEGER NOT NULL,
    "payload" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "committedAt" TIMESTAMP(3),

    CONSTRAINT "ImportBatch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."ImportError" (
    "id" UUID NOT NULL,
    "batchId" UUID NOT NULL,
    "rowNumber" INTEGER NOT NULL,
    "code" TEXT NOT NULL,
    "message" TEXT NOT NULL,

    CONSTRAINT "ImportError_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."Exam" (
    "id" UUID NOT NULL,
    "creatorId" UUID NOT NULL,
    "subjectId" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "opensAt" TIMESTAMP(3) NOT NULL,
    "closesAt" TIMESTAMP(3) NOT NULL,
    "durationSeconds" INTEGER NOT NULL,
    "status" "public"."ExamStatus" NOT NULL DEFAULT 'DRAFT',
    "shuffleQuestions" BOOLEAN NOT NULL DEFAULT true,
    "shuffleOptions" BOOLEAN NOT NULL DEFAULT true,
    "publishedAt" TIMESTAMP(3),
    "resultsPublishedAt" TIMESTAMP(3),
    "showScore" BOOLEAN NOT NULL DEFAULT false,
    "showAnswers" BOOLEAN NOT NULL DEFAULT false,
    "showExplanations" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Exam_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."ExamSelection" (
    "examId" UUID NOT NULL,
    "questionId" UUID NOT NULL,
    "baseOrder" INTEGER NOT NULL,
    "weight" DECIMAL(10,4) NOT NULL,

    CONSTRAINT "ExamSelection_pkey" PRIMARY KEY ("examId","questionId")
);

-- CreateTable
CREATE TABLE "public"."ExamRule" (
    "id" UUID NOT NULL,
    "examId" UUID NOT NULL,
    "topicId" UUID NOT NULL,
    "difficulty" "public"."Difficulty" NOT NULL,
    "count" INTEGER NOT NULL,
    "weight" DECIMAL(10,4) NOT NULL,

    CONSTRAINT "ExamRule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."ExamAssignment" (
    "examId" UUID NOT NULL,
    "classId" UUID NOT NULL,

    CONSTRAINT "ExamAssignment_pkey" PRIMARY KEY ("examId","classId")
);

-- CreateTable
CREATE TABLE "public"."ExamQuestion" (
    "id" UUID NOT NULL,
    "examId" UUID NOT NULL,
    "originalQuestionId" UUID NOT NULL,
    "originalQuestionVersion" INTEGER NOT NULL,
    "content" TEXT NOT NULL,
    "explanation" TEXT,
    "context" TEXT,
    "topicSnapshot" TEXT NOT NULL,
    "difficultySnapshot" "public"."Difficulty" NOT NULL,
    "weight" DECIMAL(10,4) NOT NULL,
    "baseOrder" INTEGER NOT NULL,
    "shuffleOptions" BOOLEAN NOT NULL,
    "source" TEXT NOT NULL,
    "license" TEXT,

    CONSTRAINT "ExamQuestion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."ExamQuestionOption" (
    "id" UUID NOT NULL,
    "examQuestionId" UUID NOT NULL,
    "content" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "isCorrect" BOOLEAN NOT NULL,

    CONSTRAINT "ExamQuestionOption_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."Attempt" (
    "id" UUID NOT NULL,
    "examId" UUID NOT NULL,
    "studentId" UUID NOT NULL,
    "status" "public"."AttemptStatus" NOT NULL DEFAULT 'IN_PROGRESS',
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deadlineAt" TIMESTAMP(3) NOT NULL,
    "submittedAt" TIMESTAMP(3),
    "correctCount" INTEGER,
    "rawEarnedWeight" DECIMAL(12,4),
    "totalWeight" DECIMAL(12,4),
    "score" DECIMAL(5,2),

    CONSTRAINT "Attempt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."AttemptQuestion" (
    "id" UUID NOT NULL,
    "attemptId" UUID NOT NULL,
    "examQuestionId" UUID NOT NULL,
    "displayOrder" INTEGER NOT NULL,
    "earnedWeight" DECIMAL(10,4),

    CONSTRAINT "AttemptQuestion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."AttemptOptionOrder" (
    "attemptQuestionId" UUID NOT NULL,
    "examOptionId" UUID NOT NULL,
    "displayOrder" INTEGER NOT NULL,

    CONSTRAINT "AttemptOptionOrder_pkey" PRIMARY KEY ("attemptQuestionId","examOptionId")
);

-- CreateTable
CREATE TABLE "public"."AttemptAnswer" (
    "attemptQuestionId" UUID NOT NULL,
    "selectedExamOptionId" UUID,
    "revision" INTEGER NOT NULL DEFAULT 0,
    "flagged" BOOLEAN NOT NULL DEFAULT false,
    "savedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AttemptAnswer_pkey" PRIMARY KEY ("attemptQuestionId")
);

-- CreateTable
CREATE TABLE "public"."ProctoringEvent" (
    "id" UUID NOT NULL,
    "attemptId" UUID NOT NULL,
    "clientEventId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "clientTime" TIMESTAMP(3) NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "metadata" JSONB,

    CONSTRAINT "ProctoringEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."AuditLog" (
    "id" UUID NOT NULL,
    "actorId" UUID,
    "action" TEXT NOT NULL,
    "entityType" TEXT NOT NULL,
    "entityId" TEXT,
    "diff" JSONB,
    "requestId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuditLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."AiGenerationJob" (
    "id" UUID NOT NULL,
    "ownerId" UUID NOT NULL,
    "status" "public"."JobStatus" NOT NULL DEFAULT 'PENDING',
    "provider" TEXT NOT NULL,
    "model" TEXT,
    "requestedSubjectId" UUID NOT NULL,
    "requestedTopicId" UUID NOT NULL,
    "requestedDifficulty" "public"."Difficulty" NOT NULL,
    "requestedCount" INTEGER NOT NULL,
    "errorCode" TEXT,
    "attemptCount" INTEGER NOT NULL DEFAULT 0,
    "leaseUntil" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AiGenerationJob_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."KnowledgeDocument" (
    "id" UUID NOT NULL,
    "ownerId" UUID NOT NULL,
    "sourceName" TEXT NOT NULL,
    "license" TEXT,
    "permissionNote" TEXT,
    "contentHash" TEXT NOT NULL,
    "storagePath" TEXT NOT NULL,
    "status" "public"."DocumentStatus" NOT NULL DEFAULT 'PENDING',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "KnowledgeDocument_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."KnowledgeChunk" (
    "id" UUID NOT NULL,
    "documentId" UUID NOT NULL,
    "page" INTEGER NOT NULL,
    "ordinal" INTEGER NOT NULL,
    "text" TEXT NOT NULL,
    "metadata" JSONB,

    CONSTRAINT "KnowledgeChunk_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."AiJobDocument" (
    "jobId" UUID NOT NULL,
    "documentId" UUID NOT NULL,

    CONSTRAINT "AiJobDocument_pkey" PRIMARY KEY ("jobId","documentId")
);

-- CreateTable
CREATE TABLE "public"."AiGeneratedCandidate" (
    "id" UUID NOT NULL,
    "jobId" UUID NOT NULL,
    "payload" JSONB NOT NULL,
    "validationErrors" JSONB,
    "status" "public"."CandidateStatus" NOT NULL DEFAULT 'DRAFT',
    "acceptedQuestionId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AiGeneratedCandidate_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "public"."User"("email");

-- CreateIndex
CREATE UNIQUE INDEX "Session_tokenHash_key" ON "public"."Session"("tokenHash");

-- CreateIndex
CREATE INDEX "Session_userId_expiresAt_idx" ON "public"."Session"("userId", "expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "Subject_code_key" ON "public"."Subject"("code");

-- CreateIndex
CREATE UNIQUE INDEX "Topic_subjectId_name_key" ON "public"."Topic"("subjectId", "name");

-- CreateIndex
CREATE INDEX "Class_lecturerId_idx" ON "public"."Class"("lecturerId");

-- CreateIndex
CREATE UNIQUE INDEX "Class_subjectId_name_term_key" ON "public"."Class"("subjectId", "name", "term");

-- CreateIndex
CREATE INDEX "Question_subjectId_topicId_difficulty_status_idx" ON "public"."Question"("subjectId", "topicId", "difficulty", "status");

-- CreateIndex
CREATE INDEX "Question_ownerId_status_idx" ON "public"."Question"("ownerId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "Question_source_externalId_key" ON "public"."Question"("source", "externalId");

-- CreateIndex
CREATE UNIQUE INDEX "QuestionOption_questionId_position_key" ON "public"."QuestionOption"("questionId", "position");

-- CreateIndex
CREATE INDEX "ImportBatch_ownerId_createdAt_idx" ON "public"."ImportBatch"("ownerId", "createdAt");

-- CreateIndex
CREATE INDEX "Exam_creatorId_status_idx" ON "public"."Exam"("creatorId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "ExamSelection_examId_baseOrder_key" ON "public"."ExamSelection"("examId", "baseOrder");

-- CreateIndex
CREATE UNIQUE INDEX "ExamRule_examId_topicId_difficulty_key" ON "public"."ExamRule"("examId", "topicId", "difficulty");

-- CreateIndex
CREATE UNIQUE INDEX "ExamQuestion_examId_originalQuestionId_key" ON "public"."ExamQuestion"("examId", "originalQuestionId");

-- CreateIndex
CREATE UNIQUE INDEX "ExamQuestion_examId_baseOrder_key" ON "public"."ExamQuestion"("examId", "baseOrder");

-- CreateIndex
CREATE UNIQUE INDEX "ExamQuestionOption_examQuestionId_position_key" ON "public"."ExamQuestionOption"("examQuestionId", "position");

-- CreateIndex
CREATE INDEX "Attempt_status_deadlineAt_idx" ON "public"."Attempt"("status", "deadlineAt");

-- CreateIndex
CREATE UNIQUE INDEX "Attempt_examId_studentId_key" ON "public"."Attempt"("examId", "studentId");

-- CreateIndex
CREATE UNIQUE INDEX "AttemptQuestion_attemptId_examQuestionId_key" ON "public"."AttemptQuestion"("attemptId", "examQuestionId");

-- CreateIndex
CREATE UNIQUE INDEX "AttemptQuestion_attemptId_displayOrder_key" ON "public"."AttemptQuestion"("attemptId", "displayOrder");

-- CreateIndex
CREATE UNIQUE INDEX "AttemptOptionOrder_attemptQuestionId_displayOrder_key" ON "public"."AttemptOptionOrder"("attemptQuestionId", "displayOrder");

-- CreateIndex
CREATE INDEX "ProctoringEvent_attemptId_receivedAt_idx" ON "public"."ProctoringEvent"("attemptId", "receivedAt");

-- CreateIndex
CREATE UNIQUE INDEX "ProctoringEvent_attemptId_clientEventId_key" ON "public"."ProctoringEvent"("attemptId", "clientEventId");

-- CreateIndex
CREATE INDEX "AuditLog_createdAt_idx" ON "public"."AuditLog"("createdAt");

-- CreateIndex
CREATE INDEX "AiGenerationJob_status_leaseUntil_idx" ON "public"."AiGenerationJob"("status", "leaseUntil");

-- CreateIndex
CREATE UNIQUE INDEX "KnowledgeDocument_ownerId_contentHash_key" ON "public"."KnowledgeDocument"("ownerId", "contentHash");

-- CreateIndex
CREATE UNIQUE INDEX "KnowledgeChunk_documentId_page_ordinal_key" ON "public"."KnowledgeChunk"("documentId", "page", "ordinal");

-- CreateIndex
CREATE UNIQUE INDEX "AiGeneratedCandidate_acceptedQuestionId_key" ON "public"."AiGeneratedCandidate"("acceptedQuestionId");

-- AddForeignKey
ALTER TABLE "public"."Session" ADD CONSTRAINT "Session_userId_fkey" FOREIGN KEY ("userId") REFERENCES "public"."User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."Topic" ADD CONSTRAINT "Topic_subjectId_fkey" FOREIGN KEY ("subjectId") REFERENCES "public"."Subject"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."Class" ADD CONSTRAINT "Class_subjectId_fkey" FOREIGN KEY ("subjectId") REFERENCES "public"."Subject"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."Class" ADD CONSTRAINT "Class_lecturerId_fkey" FOREIGN KEY ("lecturerId") REFERENCES "public"."User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."ClassMember" ADD CONSTRAINT "ClassMember_classId_fkey" FOREIGN KEY ("classId") REFERENCES "public"."Class"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."ClassMember" ADD CONSTRAINT "ClassMember_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "public"."User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."Question" ADD CONSTRAINT "Question_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "public"."User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."Question" ADD CONSTRAINT "Question_reviewedById_fkey" FOREIGN KEY ("reviewedById") REFERENCES "public"."User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."Question" ADD CONSTRAINT "Question_subjectId_fkey" FOREIGN KEY ("subjectId") REFERENCES "public"."Subject"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."Question" ADD CONSTRAINT "Question_topicId_fkey" FOREIGN KEY ("topicId") REFERENCES "public"."Topic"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."QuestionOption" ADD CONSTRAINT "QuestionOption_questionId_fkey" FOREIGN KEY ("questionId") REFERENCES "public"."Question"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."ImportBatch" ADD CONSTRAINT "ImportBatch_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "public"."User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."ImportError" ADD CONSTRAINT "ImportError_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "public"."ImportBatch"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."Exam" ADD CONSTRAINT "Exam_creatorId_fkey" FOREIGN KEY ("creatorId") REFERENCES "public"."User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."Exam" ADD CONSTRAINT "Exam_subjectId_fkey" FOREIGN KEY ("subjectId") REFERENCES "public"."Subject"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."ExamSelection" ADD CONSTRAINT "ExamSelection_examId_fkey" FOREIGN KEY ("examId") REFERENCES "public"."Exam"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."ExamSelection" ADD CONSTRAINT "ExamSelection_questionId_fkey" FOREIGN KEY ("questionId") REFERENCES "public"."Question"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."ExamRule" ADD CONSTRAINT "ExamRule_examId_fkey" FOREIGN KEY ("examId") REFERENCES "public"."Exam"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."ExamRule" ADD CONSTRAINT "ExamRule_topicId_fkey" FOREIGN KEY ("topicId") REFERENCES "public"."Topic"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."ExamAssignment" ADD CONSTRAINT "ExamAssignment_examId_fkey" FOREIGN KEY ("examId") REFERENCES "public"."Exam"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."ExamAssignment" ADD CONSTRAINT "ExamAssignment_classId_fkey" FOREIGN KEY ("classId") REFERENCES "public"."Class"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."ExamQuestion" ADD CONSTRAINT "ExamQuestion_examId_fkey" FOREIGN KEY ("examId") REFERENCES "public"."Exam"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."ExamQuestion" ADD CONSTRAINT "ExamQuestion_originalQuestionId_fkey" FOREIGN KEY ("originalQuestionId") REFERENCES "public"."Question"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."ExamQuestionOption" ADD CONSTRAINT "ExamQuestionOption_examQuestionId_fkey" FOREIGN KEY ("examQuestionId") REFERENCES "public"."ExamQuestion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."Attempt" ADD CONSTRAINT "Attempt_examId_fkey" FOREIGN KEY ("examId") REFERENCES "public"."Exam"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."Attempt" ADD CONSTRAINT "Attempt_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "public"."User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."AttemptQuestion" ADD CONSTRAINT "AttemptQuestion_attemptId_fkey" FOREIGN KEY ("attemptId") REFERENCES "public"."Attempt"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."AttemptQuestion" ADD CONSTRAINT "AttemptQuestion_examQuestionId_fkey" FOREIGN KEY ("examQuestionId") REFERENCES "public"."ExamQuestion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."AttemptOptionOrder" ADD CONSTRAINT "AttemptOptionOrder_attemptQuestionId_fkey" FOREIGN KEY ("attemptQuestionId") REFERENCES "public"."AttemptQuestion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."AttemptOptionOrder" ADD CONSTRAINT "AttemptOptionOrder_examOptionId_fkey" FOREIGN KEY ("examOptionId") REFERENCES "public"."ExamQuestionOption"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."AttemptAnswer" ADD CONSTRAINT "AttemptAnswer_attemptQuestionId_fkey" FOREIGN KEY ("attemptQuestionId") REFERENCES "public"."AttemptQuestion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."AttemptAnswer" ADD CONSTRAINT "AttemptAnswer_selectedExamOptionId_fkey" FOREIGN KEY ("selectedExamOptionId") REFERENCES "public"."ExamQuestionOption"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."ProctoringEvent" ADD CONSTRAINT "ProctoringEvent_attemptId_fkey" FOREIGN KEY ("attemptId") REFERENCES "public"."Attempt"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."AuditLog" ADD CONSTRAINT "AuditLog_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "public"."User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."AiGenerationJob" ADD CONSTRAINT "AiGenerationJob_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "public"."User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."KnowledgeDocument" ADD CONSTRAINT "KnowledgeDocument_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "public"."User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."KnowledgeChunk" ADD CONSTRAINT "KnowledgeChunk_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "public"."KnowledgeDocument"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."AiJobDocument" ADD CONSTRAINT "AiJobDocument_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "public"."AiGenerationJob"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."AiJobDocument" ADD CONSTRAINT "AiJobDocument_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "public"."KnowledgeDocument"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."AiGeneratedCandidate" ADD CONSTRAINT "AiGeneratedCandidate_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "public"."AiGenerationJob"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."AiGeneratedCandidate" ADD CONSTRAINT "AiGeneratedCandidate_acceptedQuestionId_fkey" FOREIGN KEY ("acceptedQuestionId") REFERENCES "public"."Question"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Domain invariants which Prisma cannot express directly.
CREATE UNIQUE INDEX "QuestionOption_one_correct_per_question"
  ON "public"."QuestionOption" ("questionId") WHERE "isCorrect" = true;
CREATE UNIQUE INDEX "ExamQuestionOption_one_correct_per_question"
  ON "public"."ExamQuestionOption" ("examQuestionId") WHERE "isCorrect" = true;
ALTER TABLE "public"."ExamRule" ADD CONSTRAINT "ExamRule_positive_count_weight"
  CHECK ("count" > 0 AND "weight" > 0);
ALTER TABLE "public"."ExamSelection" ADD CONSTRAINT "ExamSelection_positive_weight"
  CHECK ("weight" > 0);
ALTER TABLE "public"."ExamQuestion" ADD CONSTRAINT "ExamQuestion_positive_weight"
  CHECK ("weight" > 0);
ALTER TABLE "public"."Exam" ADD CONSTRAINT "Exam_valid_schedule"
  CHECK ("opensAt" < "closesAt" AND "durationSeconds" > 0);
ALTER TABLE "public"."AttemptAnswer" ADD CONSTRAINT "AttemptAnswer_nonnegative_revision"
  CHECK ("revision" >= 0);
