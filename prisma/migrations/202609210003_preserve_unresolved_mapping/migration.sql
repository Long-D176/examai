-- Forward correction: never classify legacy exams without reviewed evidence.
ALTER TABLE "Exam" ALTER COLUMN "type" DROP DEFAULT;
ALTER TABLE "Exam" ALTER COLUMN "type" DROP NOT NULL;
UPDATE "Exam" SET "type" = NULL
WHERE "id"::text IN (SELECT "entityId" FROM "_AcademicMigrationReport" WHERE "kind" = 'EXAM_TYPE_REVIEW');
UPDATE "_AcademicMigrationReport" SET "details" = ("details" - 'preservedType') || '{"requiresManualMapping":true}'::jsonb
WHERE "kind" = 'EXAM_TYPE_REVIEW';

ALTER TABLE "Semester" ADD COLUMN "mappingVerified" BOOLEAN NOT NULL DEFAULT TRUE;
UPDATE "Semester" SET "mappingVerified" = FALSE
WHERE "id"::text IN (SELECT "entityId" FROM "_AcademicMigrationReport" WHERE "kind" = 'SEMESTER_MAPPING_REVIEW');

-- Existing students need profiles without fabricated official student codes.
ALTER TABLE "StudentProfile" ALTER COLUMN "studentCode" DROP NOT NULL;
INSERT INTO "StudentProfile" ("userId", "updatedAt")
SELECT "id", CURRENT_TIMESTAMP FROM "User" WHERE "role" = 'STUDENT'
ON CONFLICT ("userId") DO NOTHING;

ALTER TABLE "ClassMember" DROP CONSTRAINT "ClassMember_classId_fkey";
ALTER TABLE "ClassMember" ADD CONSTRAINT "ClassMember_classId_fkey"
FOREIGN KEY ("classId") REFERENCES "Class"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
