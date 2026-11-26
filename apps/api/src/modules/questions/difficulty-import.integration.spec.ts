import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { importDifficultyDecisions } from './difficulty-import-store';

const prisma = new PrismaClient();
const ownerId = randomUUID();
const subjectId = randomUUID();
let initialized = false;
beforeAll(async () => {
  if (!new URL(process.env.DATABASE_URL ?? '').pathname.endsWith('_test')) throw new Error('TEST_DATABASE_REQUIRED');
  await prisma.user.create({ data: { id: ownerId, email: `${ownerId}@test.local`, displayName: 'Test', role: 'LECTURER', passwordHash: 'test' } });
  initialized = true;
  await prisma.subject.create({ data: { id: subjectId, code: subjectId, name: 'Test' } });
});
afterAll(async () => {
  if (initialized) {
    await prisma.question.deleteMany({ where: { ownerId } });
    await prisma.subject.deleteMany({ where: { id: subjectId } });
    await prisma.user.delete({ where: { id: ownerId } });
  }
  await prisma.$disconnect();
});
async function question(status: 'PENDING' | 'APPROVED' | 'DRAFT' = 'PENDING', difficulty: 'UNKNOWN' | 'EASY' = 'UNKNOWN') {
  return prisma.question.create({ data: { ownerId, subjectId, content: 'Synthetic test', source: 'synthetic', status, difficulty } });
}
it('dry run preserves all fields; apply only updates pending unknown and is idempotent', async () => {
  const qs = await Promise.all([question(), question('APPROVED'), question('DRAFT'), question('PENDING', 'EASY')]);
  const decisions = [...qs.map((q) => ({ questionId: q.id, difficulty: 'HARD' as const })), { questionId: randomUUID(), difficulty: 'MEDIUM' as const }];
  expect(await importDifficultyDecisions(prisma, decisions)).toEqual({ eligible: 1, missing: 1, ineligible: 3, written: 0, apply: false });
  expect(await prisma.question.findUnique({ where: { id: qs[0].id } })).toEqual(qs[0]);
  expect((await importDifficultyDecisions(prisma, decisions, true)).written).toBe(1);
  const updated = await prisma.question.findUniqueOrThrow({ where: { id: qs[0].id } });
  expect(updated).toEqual({ ...qs[0], difficulty: 'HARD', version: qs[0].version + 1, updatedAt: updated.updatedAt });
  for (const q of qs.slice(1)) expect(await prisma.question.findUnique({ where: { id: q.id } })).toEqual(q);
  expect((await importDifficultyDecisions(prisma, decisions, true)).written).toBe(0);
});
it('rechecks eligibility after waiting for a concurrent edit holding FOR UPDATE', async () => {
  const q = await question();
  let release!: () => void;
  let locked!: () => void;
  const acquired = new Promise<void>((resolve) => { locked = resolve; });
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const edit = prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "Question" WHERE "id" = ${q.id}::uuid FOR UPDATE`;
    locked();
    await gate;
    await tx.question.update({ where: { id: q.id }, data: { difficulty: 'EASY' } });
  });
  await acquired;
  const importing = importDifficultyDecisions(prisma, [{ questionId: q.id, difficulty: 'HARD' }], true);
  let settled = false;
  void importing.then(() => { settled = true; }, () => { settled = true; });
  try {
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(settled).toBe(false);
  } finally { release(); }
  await edit;
  expect((await importing).written).toBe(0);
  expect((await prisma.question.findUniqueOrThrow({ where: { id: q.id } })).difficulty).toBe('EASY');
});

it('rolls back earlier updates if a later database operation fails', async () => {
  const q = await question();
  await expect(importDifficultyDecisions(prisma, [
    { questionId: q.id, difficulty: 'HARD' },
    { questionId: 'zz-invalid-uuid', difficulty: 'EASY' },
  ], true)).rejects.toThrow();
  expect(await prisma.question.findUnique({ where: { id: q.id } })).toEqual(q);
});
