import { describe, expect, it, vi } from 'vitest';
import type { Prisma } from '@prisma/client';
import { notifyAttemptRecorded } from './notices';

describe('attempt receipt', () => {
  it.each(['SUBMITTED', 'AUTO_SUBMITTED'])('formats %s with exam and Vietnam time, without score', async status => {
    const createMany = vi.fn().mockResolvedValue({ count: 1 });
    const tx = { notification: { createMany } } as unknown as Prisma.TransactionClient;
    await notifyAttemptRecorded(tx, { id: 'a', examId: 'e', studentId: 's', status, submittedAt: new Date('2026-11-19T17:05:00Z') }, 'Kỳ thi Toán');
    expect(createMany.mock.calls[0][0]).toMatchObject({ skipDuplicates: true, data: [{
      title: 'Bài làm đã được ghi nhận',
      body: 'Kỳ thi Toán · nộp lúc 00:05 20/11' + (status === 'AUTO_SUBMITTED' ? ' (hệ thống tự thu bài)' : ''),
      dedupeKey: 'attempt:a',
    }] });
    expect(createMany.mock.calls[0][0].data[0]).not.toHaveProperty('score');
  });
});
