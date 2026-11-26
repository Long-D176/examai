-- Academic model expansion. Existing Class/ClassMember/ExamAssignment tables and IDs are retained.
CREATE TYPE "EnrollmentStatus" AS ENUM ('ENROLLED', 'WITHDRAWN', 'COMPLETED');
CREATE TYPE "ExamType" AS ENUM ('CENTRALIZED', 'CLASS_BASED');
CREATE TYPE "ExamCandidateStatus" AS ENUM ('ELIGIBLE', 'REVOKED');

CREATE TABLE "AdministrativeClass" (
  "id" UUID NOT NULL,
  "code" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "AdministrativeClass_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "AdministrativeClass_code_key" ON "AdministrativeClass"("code");

CREATE TABLE "StudentProfile" (
  "userId" UUID NOT NULL,
  "studentCode" TEXT NOT NULL,
  "administrativeClassId" UUID,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "StudentProfile_pkey" PRIMARY KEY ("userId")
);
CREATE UNIQUE INDEX "StudentProfile_studentCode_key" ON "StudentProfile"("studentCode");
CREATE INDEX "StudentProfile_administrativeClassId_idx" ON "StudentProfile"("administrativeClassId");

CREATE TABLE "Semester" (
  "id" UUID NOT NULL,
  "code" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "academicYear" TEXT NOT NULL,
  "startsAt" TIMESTAMP(3) NOT NULL,
  "endsAt" TIMESTAMP(3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "Semester_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "Semester_code_key" ON "Semester"("code");

ALTER TABLE "Class" ADD COLUMN "semesterId" UUID;
ALTER TABLE "Class" ADD COLUMN "code" TEXT;
ALTER TABLE "ClassMember" ADD COLUMN "status" "EnrollmentStatus" NOT NULL DEFAULT 'ENROLLED';
ALTER TABLE "ClassMember" ADD COLUMN "withdrawnAt" TIMESTAMP(3);
ALTER TABLE "Exam" ADD COLUMN "semesterId" UUID;
ALTER TABLE "Exam" ADD COLUMN "type" "ExamType" NOT NULL DEFAULT 'CLASS_BASED';

-- Exact legacy term values receive an explicit reviewable placeholder mapping. This is not
-- presented as a verified academic calendar; operators must review the report below.
INSERT INTO "Semester" ("id", "code", "name", "academicYear", "startsAt", "endsAt")
SELECT (md5('examai-semester:' || "term"))::uuid,
       'LEGACY-' || upper(substr(md5("term"), 1, 10)),
       "term", "term", TIMESTAMP '1900-01-01', TIMESTAMP '2100-12-31'
FROM "Class" GROUP BY "term";

UPDATE "Class" c
SET "semesterId" = (md5('examai-semester:' || c."term"))::uuid,
    "code" = 'SEC-' || upper(substr(replace(c."id"::text, '-', ''), 1, 12));

ALTER TABLE "Class" ALTER COLUMN "semesterId" SET NOT NULL;
ALTER TABLE "Class" ALTER COLUMN "code" SET NOT NULL;
CREATE UNIQUE INDEX "Class_code_key" ON "Class"("code");
CREATE INDEX "Class_subjectId_semesterId_idx" ON "Class"("subjectId", "semesterId");
CREATE INDEX "ClassMember_studentId_status_idx" ON "ClassMember"("studentId", "status");

-- An exam gets a semester only when every retained scope row resolves to exactly one semester.
UPDATE "Exam" e SET "semesterId" = x."semesterId"
FROM (
  SELECT ea."examId", min(c."semesterId"::text)::uuid AS "semesterId"
  FROM "ExamAssignment" ea JOIN "Class" c ON c."id" = ea."classId"
  GROUP BY ea."examId" HAVING count(DISTINCT c."semesterId") = 1
) x WHERE e."id" = x."examId";

CREATE TABLE "ExamCandidate" (
  "id" UUID NOT NULL,
  "examId" UUID NOT NULL,
  "studentId" UUID NOT NULL,
  "status" "ExamCandidateStatus" NOT NULL DEFAULT 'ELIGIBLE',
  "addedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "revokedAt" TIMESTAMP(3),
  "reason" TEXT,
  CONSTRAINT "ExamCandidate_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ExamCandidate_examId_studentId_key" ON "ExamCandidate"("examId", "studentId");
CREATE INDEX "ExamCandidate_studentId_status_idx" ON "ExamCandidate"("studentId", "status");

CREATE TABLE "CandidateEnrollmentSource" (
  "candidateId" UUID NOT NULL,
  "sectionId" UUID NOT NULL,
  "studentId" UUID NOT NULL,
  CONSTRAINT "CandidateEnrollmentSource_pkey" PRIMARY KEY ("candidateId", "sectionId")
);
CREATE INDEX "CandidateEnrollmentSource_sectionId_studentId_idx" ON "CandidateEnrollmentSource"("sectionId", "studentId");

-- Preserve every historical attempt owner. For published legacy exams, also freeze the currently
-- observable active roster; this is explicitly not claimed to reconstruct a past roster.
INSERT INTO "ExamCandidate" ("id", "examId", "studentId", "status", "addedAt")
SELECT (md5('candidate:' || a."examId"::text || ':' || a."studentId"::text))::uuid,
       a."examId", a."studentId", 'ELIGIBLE', min(a."startedAt")
FROM "Attempt" a GROUP BY a."examId", a."studentId"
ON CONFLICT ("examId", "studentId") DO NOTHING;

INSERT INTO "ExamCandidate" ("id", "examId", "studentId", "status")
SELECT (md5('candidate:' || ea."examId"::text || ':' || cm."studentId"::text))::uuid,
       ea."examId", cm."studentId", 'ELIGIBLE'
FROM "ExamAssignment" ea
JOIN "Exam" e ON e."id" = ea."examId" AND e."status" <> 'DRAFT'
JOIN "ClassMember" cm ON cm."classId" = ea."classId" AND cm."status" = 'ENROLLED'
ON CONFLICT ("examId", "studentId") DO NOTHING;

INSERT INTO "CandidateEnrollmentSource" ("candidateId", "sectionId", "studentId")
SELECT ec."id", ea."classId", ec."studentId"
FROM "ExamCandidate" ec
JOIN "ExamAssignment" ea ON ea."examId" = ec."examId"
JOIN "ClassMember" cm ON cm."classId" = ea."classId" AND cm."studentId" = ec."studentId"
ON CONFLICT DO NOTHING;

-- Persistent, read-only migration findings for operator review.
CREATE TABLE "_AcademicMigrationReport" (
  "kind" TEXT NOT NULL,
  "entityId" TEXT NOT NULL,
  "details" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "_AcademicMigrationReport_pkey" PRIMARY KEY ("kind", "entityId")
);
INSERT INTO "_AcademicMigrationReport" ("kind", "entityId", "details")
SELECT 'SEMESTER_MAPPING_REVIEW', s."id"::text,
       jsonb_build_object('legacyTerm', s."name", 'proposedCode', s."code", 'calendarVerified', false)
FROM "Semester" s ON CONFLICT DO NOTHING;
INSERT INTO "_AcademicMigrationReport" ("kind", "entityId", "details")
SELECT 'EXAM_TYPE_REVIEW', e."id"::text,
       jsonb_build_object('preservedType', 'CLASS_BASED', 'creatorRole', u."role", 'scheduleMode', e."mode")
FROM "Exam" e JOIN "User" u ON u."id" = e."creatorId" ON CONFLICT DO NOTHING;
INSERT INTO "_AcademicMigrationReport" ("kind", "entityId", "details")
SELECT 'EXAM_MIXED_SEMESTER', e."id"::text,
       jsonb_build_object('title', e."title", 'requiresManualMapping', true)
FROM "Exam" e WHERE e."semesterId" IS NULL ON CONFLICT DO NOTHING;

ALTER TABLE "StudentProfile" ADD CONSTRAINT "StudentProfile_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "StudentProfile" ADD CONSTRAINT "StudentProfile_administrativeClassId_fkey" FOREIGN KEY ("administrativeClassId") REFERENCES "AdministrativeClass"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Class" ADD CONSTRAINT "Class_semesterId_fkey" FOREIGN KEY ("semesterId") REFERENCES "Semester"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Exam" ADD CONSTRAINT "Exam_semesterId_fkey" FOREIGN KEY ("semesterId") REFERENCES "Semester"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ExamCandidate" ADD CONSTRAINT "ExamCandidate_examId_fkey" FOREIGN KEY ("examId") REFERENCES "Exam"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ExamCandidate" ADD CONSTRAINT "ExamCandidate_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "CandidateEnrollmentSource" ADD CONSTRAINT "CandidateEnrollmentSource_candidateId_fkey" FOREIGN KEY ("candidateId") REFERENCES "ExamCandidate"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "CandidateEnrollmentSource" ADD CONSTRAINT "CandidateEnrollmentSource_sectionId_studentId_fkey" FOREIGN KEY ("sectionId", "studentId") REFERENCES "ClassMember"("classId", "studentId") ON DELETE RESTRICT ON UPDATE CASCADE;
