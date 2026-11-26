CREATE TABLE "LecturerSubject" (
    "lecturerId" UUID NOT NULL,
    "subjectId" UUID NOT NULL,
    "assignedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LecturerSubject_pkey" PRIMARY KEY ("lecturerId","subjectId")
);

CREATE INDEX "LecturerSubject_subjectId_idx" ON "LecturerSubject"("subjectId");

ALTER TABLE "LecturerSubject" ADD CONSTRAINT "LecturerSubject_lecturerId_fkey"
FOREIGN KEY ("lecturerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "LecturerSubject" ADD CONSTRAINT "LecturerSubject_subjectId_fkey"
FOREIGN KEY ("subjectId") REFERENCES "Subject"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Preserve existing lecturer capabilities during upgrade by assigning subjects
-- already evidenced by their classes, questions or exams.
INSERT INTO "LecturerSubject" ("lecturerId", "subjectId")
SELECT DISTINCT assignments."lecturerId", assignments."subjectId"
FROM (
    SELECT "lecturerId", "subjectId" FROM "Class"
    UNION
    SELECT "ownerId" AS "lecturerId", "subjectId" FROM "Question"
    UNION
    SELECT "creatorId" AS "lecturerId", "subjectId" FROM "Exam"
) assignments
JOIN "User" users ON users."id" = assignments."lecturerId" AND users."role" = 'LECTURER'
ON CONFLICT DO NOTHING;
