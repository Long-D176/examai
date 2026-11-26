import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

async function main() {
  const [counts] = await prisma.$queryRaw<Array<Record<string, bigint | string | null>>>`
    SELECT
      (SELECT count(*) FROM "User") AS users,
      (SELECT count(*) FROM "Attempt") AS attempts,
      (SELECT count(*) FROM "AttemptAnswer") AS answers,
      (SELECT count(*) FROM "ExamQuestion") AS snapshots,
      (SELECT coalesce(sum("score"), 0)::text FROM "Attempt") AS score_sum,
      (SELECT coalesce(md5(string_agg(md5("id"::text || "content" || "weight"::text), '' ORDER BY "id")), '') FROM "ExamQuestion") AS snapshot_checksum
  `;
  const findings = await prisma.$queryRaw<Array<{ kind: string; entityId: string; details: unknown }>>`
    SELECT "kind", "entityId", "details" FROM "_AcademicMigrationReport" ORDER BY "kind", "entityId"
  `;
  const serializedCounts = Object.fromEntries(Object.entries(counts).map(([key, value]) => [key, typeof value === 'bigint' ? value.toString() : value]));
  console.info(JSON.stringify({ generatedAt: new Date().toISOString(), counts: serializedCounts, findings }, null, 2));
}

main().finally(() => prisma.$disconnect());
