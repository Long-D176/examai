import { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { createWorker } from './worker';
const prisma = new PrismaClient();
beforeAll(() => { if (!new URL(process.env.DATABASE_URL ?? '').pathname.endsWith('_test')) throw new Error('Requires _test database'); });
afterAll(() => prisma.$disconnect());
it('skips overdue frozen attempts and rechecks their extended deadline after acquiring the row lock', async () => {
  const stamp = randomUUID();
  const user = await prisma.user.create({ data: { email: `worker-freeze-${stamp}@test.local`, displayName: 'Fixture', passwordHash: 'test', role: 'STUDENT' } });
  const subject = await prisma.subject.create({ data: { code: stamp, name: 'Freeze worker' } });
  const exam = await prisma.exam.create({ data: { creatorId: user.id, subjectId: subject.id, title: 'Freeze worker', status: 'PUBLISHED', opensAt: new Date(Date.now() - 60000), closesAt: new Date(Date.now() - 1000), durationSeconds: 60, frozenAt: new Date(Date.now() - 30000) } });
  const attempt = await prisma.attempt.create({ data: { examId: exam.id, studentId: user.id, deadlineAt: new Date(Date.now() - 1000) } });
  const worker = createWorker({ prisma, log: () => undefined });
  await worker.finalizeOverdue();
  expect(await prisma.attempt.findUnique({ where: { id: attempt.id } })).toMatchObject({ status: 'IN_PROGRESS' });
  await prisma.$transaction([
    prisma.exam.update({ where: { id: exam.id }, data: { frozenAt: null, closesAt: new Date(Date.now() + 30000), frozenSecondsTotal: 31 } }),
    prisma.attempt.update({ where: { id: attempt.id }, data: { deadlineAt: new Date(Date.now() + 30000), frozenSecondsTotal: 31 } }),
  ]);
  await worker.finalizeOverdue();
  expect(await prisma.attempt.findUnique({ where: { id: attempt.id } })).toMatchObject({ status: 'IN_PROGRESS' });
  await prisma.attempt.update({ where: { id: attempt.id }, data: { deadlineAt: new Date(Date.now() - 1000) } });
  // Other fixtures may have overdue attempts; drain bounded batches until this attempt is processed.
  for (let i = 0; i < 20; i++) {
    await worker.finalizeOverdue();
    if ((await prisma.attempt.findUniqueOrThrow({ where: { id: attempt.id } })).status !== 'IN_PROGRESS') break;
  }
  expect(await prisma.attempt.findUnique({ where: { id: attempt.id } })).toMatchObject({ status: 'AUTO_SUBMITTED' });
});
