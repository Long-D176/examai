-- Rename in place to preserve users, relations and existing sessions.
ALTER TYPE "Role" RENAME VALUE 'ADMIN' TO 'TECHNICIAN';
ALTER TYPE "Role" ADD VALUE 'OWNER';
CREATE TYPE "SessionAudience" AS ENUM ('APP', 'OWNER');
ALTER TABLE "Session" ADD COLUMN "audience" "SessionAudience" NOT NULL DEFAULT 'APP';
