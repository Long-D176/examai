import type { PrismaClient } from '@prisma/client';
import type { DifficultyDecision } from './difficulty-import-logic';

/** One atomic batch; locks are acquired in a stable order to avoid importer deadlocks. */
export async function importDifficultyDecisions(prisma: PrismaClient, decisions: DifficultyDecision[], apply = false) {
  return prisma.$transaction(async (tx) => {
    const stats = { eligible: 0, missing: 0, ineligible: 0, written: 0, apply };
    for (const decision of [...decisions].sort((a, b) => a.questionId.localeCompare(b.questionId))) {
      const rows = await tx.$queryRaw<{ status: string; difficulty: string }[]>`
        SELECT "status", "difficulty" FROM "Question" WHERE "id" = ${decision.questionId}::uuid FOR UPDATE`;
      if (!rows.length) { stats.missing++; continue; }
      if (rows[0].status !== 'PENDING' || rows[0].difficulty !== 'UNKNOWN') { stats.ineligible++; continue; }
      stats.eligible++;
      if (apply) {
        await tx.question.update({ where: { id: decision.questionId }, data: { difficulty: decision.difficulty, version: { increment: 1 } } });
        stats.written++;
      }
    }
    return stats;
  }, { timeout: 60_000 });
}
