import { ConflictException } from '@nestjs/common';
import type { AiInsight, Prisma } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service';

export function visibleInsight(item: AiInsight | null) {
  if (!item) return null;
  return { id: item.id, status: item.status, isMock: item.provider === 'mock', result: item.result,
    completedAt: item.completedAt, draftId: item.draftId, rejectedAt: item.rejectedAt, reason: item.reason };
}

export async function queueInsight(db: PrismaService, task: {
  kind: 'DIFFICULTY' | 'IMPROVE'; ownerId: string; questionId: string; version: number;
  snapshotId?: string; key: string; input: Prisma.InputJsonObject;
}) {
  const provider = (process.env.AI_PROVIDER || 'mock').trim().toLowerCase();
  if (provider === 'disabled') throw new ConflictException('AI đang tắt trên máy chủ.');
  const data = { ...task, provider, model: process.env.AI_MODEL || null };
  const row = await db.aiInsight.upsert({ where: { key: task.key }, create: data, update: {} });
  if (row.status === 'FAILED' || (row.status === 'SUCCEEDED' && row.provider === 'mock' && provider !== 'mock' && !row.draftId && !row.rejectedAt)) {
    await db.aiInsight.updateMany({ where: { id: row.id, status: row.status, attempt: row.attempt, draftId: null, rejectedAt: null },
      data: { provider, model: data.model, status: 'PENDING', input: task.input, attempt: 0, errorCode: null, completedAt: null, result: {} } });
    return visibleInsight(await db.aiInsight.findUniqueOrThrow({ where: { key: task.key } }));
  }
  return visibleInsight(row);
}

export function performance(received: number, answered: number, correct: number) {
  const rate = received ? correct / received : null;
  const observed = received < 10 || rate === null ? null : rate >= 0.8 ? 'EASY' : rate < 0.4 ? 'HARD' : 'MEDIUM';
  return { rate, answeredRate: answered ? correct / answered : null, skipRate: received ? (received - answered) / received : null,
    observed, tentative: received < 30 };
}
