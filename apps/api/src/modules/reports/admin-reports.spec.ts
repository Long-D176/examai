import { describe, expect, it, vi } from 'vitest';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AdminReportsController } from './reports.controller';

function fixture() {
  const prisma = {
    exam: { findMany: vi.fn().mockResolvedValue([{ id: 'scored', _count: { attempts: 4, candidates: 6 } }, { id: 'empty' }]) },
    attempt: { groupBy: vi.fn().mockResolvedValue([
      { examId: 'scored', _count: { _all: 3, score: 2 }, _avg: { score: new Prisma.Decimal(7.5) } },
    ]) },
  };
  return { prisma, controller: new AdminReportsController(prisma as unknown as PrismaService) };
}
describe('Admin report aggregates', () => {
  it('groups only submitted attempts, preserves counts and distinguishes null scores from missing attempts', async () => {
    const { controller, prisma } = fixture();
    const result = await controller.exams();
    expect(result.items).toEqual([
      { id: 'scored', _count: { attempts: 4, candidates: 6 }, submittedCount: 3, scoredCount: 2, averageScore: 7.5 },
      { id: 'empty', submittedCount: 0, scoredCount: 0, averageScore: null },
    ]);
    expect(prisma.attempt.groupBy).toHaveBeenCalledExactlyOnceWith({
      by: ['examId'], where: { examId: { in: ['scored', 'empty'] }, status: { in: ['SUBMITTED', 'AUTO_SUBMITTED'] } },
      _count: { _all: true, score: true }, _avg: { score: true },
    });
  });
  it('rejects invalid status and type before querying', async () => {
    const { controller, prisma } = fixture();
    await expect(controller.exams(undefined, undefined, 'invalid')).rejects.toThrow();
    await expect(controller.exams(undefined, undefined, undefined, undefined, 'PUBLISHED,invalid')).rejects.toThrow();
    expect(prisma.exam.findMany).not.toHaveBeenCalled();
  });
});
