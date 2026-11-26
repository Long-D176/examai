import { readFileSync } from 'node:fs';
import { PrismaClient } from '@prisma/client';
import { parseDifficultyDecisions, parseDifficultyImportArgs } from '../apps/api/src/modules/questions/difficulty-import-logic';
import { importDifficultyDecisions } from '../apps/api/src/modules/questions/difficulty-import-store';

async function main() {
  // Validate flags and the entire CSV before constructing a database client.
  const { file, apply } = parseDifficultyImportArgs(process.argv.slice(2));
  const { decisions, ...counts } = parseDifficultyDecisions(readFileSync(file, 'utf8'));
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL_REQUIRED');
  const prisma = new PrismaClient();
  try {
    console.log(JSON.stringify({ ...counts, ...await importDifficultyDecisions(prisma, decisions, apply) }));
  } finally { await prisma.$disconnect(); }
}

void main().catch(() => {
  // Prisma/CSV errors can contain connection details or source cells: never print raw errors.
  console.error('DIFFICULTY_IMPORT_FAILED: kiểm tra CSV, DATABASE_URL và --apply --backup-confirmed; không in dữ liệu đầu vào.');
  process.exitCode = 1;
});
