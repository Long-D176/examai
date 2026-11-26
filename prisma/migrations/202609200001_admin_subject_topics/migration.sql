CREATE TABLE "SubjectTopic" (
    "id" UUID NOT NULL,
    "subjectId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SubjectTopic_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "SubjectTopic_subjectId_name_key" ON "SubjectTopic"("subjectId", "name");
ALTER TABLE "SubjectTopic" ADD CONSTRAINT "SubjectTopic_subjectId_fkey"
FOREIGN KEY ("subjectId") REFERENCES "Subject"("id") ON DELETE CASCADE ON UPDATE CASCADE;
