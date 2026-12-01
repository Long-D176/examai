ALTER TABLE "Attempt" ADD COLUMN "deviceHash" TEXT;

UPDATE "Exam" SET "singleDevice" = true WHERE NOT "singleDevice";
