import { ConflictException } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaService } from '../../prisma/prisma.service';
import type { AuthUser } from '../../shared/auth.types';
import { CreateQuestionDto } from './dto';
import { QuestionsController } from './questions.controller';
import { QuestionsService } from './questions.service';

// K-010: không được duyệt một phiên bản câu hỏi khác với bản người duyệt đã đọc.
const prisma = new PrismaClient();
const service = new QuestionsService(prisma as PrismaService);
const controller = new QuestionsController(service, prisma as PrismaService);
const suffix = `${Date.now()}`;
let reviewer: AuthUser;
let authorId = '';
let subjectId = '';
const questionIds: string[] = [];

function dto(content: string): CreateQuestionDto {
  return {
    subjectId,
    content,
    difficulty: 'EASY',
    options: [0, 1, 2, 3].map((index) => ({ content: `${content} — phương án ${index}`, isCorrect: index === 0 })),
  };
}

async function pending(content: string) {
  const question = await service.create(authorId, dto(content), 'PENDING');
  questionIds.push(question.id);
  return question;
}

describe('question approval versioning', () => {
  beforeAll(async () => {
    if (!new URL(process.env.DATABASE_URL ?? '').pathname.endsWith('_test')) throw new Error('Fixture requires an isolated database ending in _test');
    const user = await prisma.user.create({ data: { email: `approval-${suffix}@test.local`, displayName: 'GV duyệt', passwordHash: 'test', role: 'LECTURER', canReviewQuestions: true } });
    reviewer = { id: user.id, role: 'LECTURER', canReviewQuestions: true } as AuthUser;
    subjectId = (await prisma.subject.create({ data: { code: `APR-${suffix}`, name: 'Approval' } })).id;
    await prisma.lecturerSubject.create({ data: { lecturerId: user.id, subjectId } });
    authorId = (await prisma.user.create({ data: { email: `approval-author-${suffix}@test.local`, displayName: 'Tác giả', passwordHash: 'test', role: 'LECTURER', canReviewQuestions: true } })).id;
    await prisma.lecturerSubject.create({ data: { lecturerId: authorId, subjectId } });
  });

  afterAll(async () => {
    await prisma.auditLog.deleteMany({ where: { entityId: { in: questionIds } } });
    await prisma.questionOption.deleteMany({ where: { questionId: { in: questionIds } } });
    await prisma.question.deleteMany({ where: { id: { in: questionIds } } });
    if (subjectId) await prisma.subject.delete({ where: { id: subjectId } });
    if (reviewer) await prisma.user.delete({ where: { id: reviewer.id } });
    if (authorId) await prisma.user.delete({ where: { id: authorId } });
    await prisma.$disconnect();
  });

  it('refuses to approve when the question changed after the reviewer read it', async () => {
    const question = await pending(`Câu duyệt một ${suffix}`);
    await service.update(question.id, authorId, { ...dto(`Câu duyệt một đã sửa ${suffix}`), version: question.version });
    await expect(controller.approve(question.id, reviewer, { version: question.version })).rejects.toBeInstanceOf(ConflictException);
    expect((await prisma.question.findUniqueOrThrow({ where: { id: question.id } })).status).toBe('PENDING');
    const approved = await controller.approve(question.id, reviewer, { version: question.version + 1 });
    expect(approved.status).toBe('APPROVED');
    expect((await prisma.auditLog.findFirstOrThrow({ where: { entityId: question.id, action: 'Duyệt câu hỏi' } })).diff).toEqual({ metadata: { selfApproval: false }, version: question.version + 1 });
  });

  it('cho tự duyệt và ghi cờ trong audit đơn lẻ lẫn hàng loạt', async () => {
    const own = { ...reviewer, id: authorId };
    const first = await pending(`Câu tự duyệt đơn ${suffix}`);
    await controller.approve(first.id, own, { version: first.version });
    const second = await pending(`Câu tự duyệt lô ${suffix}`);
    expect((await controller.bulkApprove(own, { ids: [second.id] })).approvedIds).toEqual([second.id]);
    const logs = await prisma.auditLog.findMany({ where: { entityId: { in: [first.id, second.id] } } });
    expect(logs).toHaveLength(2);
    expect(logs.every(log => (log.diff as { metadata: { selfApproval: boolean } }).metadata.selfApproval)).toBe(true);
  });

  it('never leaves an edited version approved when approve and edit run concurrently', async () => {
    for (let round = 0; round < 8; round++) {
      const question = await pending(`Câu duyệt đua ${suffix} ${round}`);
      await Promise.allSettled([
        controller.approve(question.id, reviewer, { version: question.version }),
        service.update(question.id, authorId, { ...dto(`Câu duyệt đua đã sửa ${suffix} ${round}`), version: question.version }),
      ]);
      const stored = await prisma.question.findUniqueOrThrow({ where: { id: question.id } });
      expect(stored.version).toBe(question.version + 1);
      expect(stored.status).toBe('PENDING');
      expect(stored.reviewedAt).toBeNull();
    }
  });

  it('skips changed questions in bulk approval and reports why', async () => {
    const unchanged = await pending(`Câu hàng loạt giữ nguyên ${suffix}`);
    const changed = await pending(`Câu hàng loạt bị sửa ${suffix}`);
    await service.update(changed.id, authorId, { ...dto(`Câu hàng loạt đã sửa ${suffix}`), version: changed.version });
    const result = await controller.bulkApprove(reviewer, {
      ids: [unchanged.id, changed.id],
      versions: { [unchanged.id]: unchanged.version, [changed.id]: changed.version },
    });
    expect(result.approvedIds).toEqual([unchanged.id]);
    expect(result.skippedIds).toEqual([changed.id]);
    expect(result.errors[0].reason).toContain('đã được sửa');
    expect((await prisma.question.findUniqueOrThrow({ where: { id: changed.id } })).status).toBe('PENDING');
  });

  it('refuses to reject a version the reviewer did not see, then rejects the current one with the reason', async () => {
    const question = await pending(`Câu từ chối ${suffix}`);
    await service.update(question.id, authorId, { ...dto(`Câu từ chối đã sửa ${suffix}`), version: question.version });
    await expect(controller.reject(question.id, reviewer, { reason: 'Đáp án sai', version: question.version })).rejects.toBeInstanceOf(ConflictException);
    expect((await prisma.question.findUniqueOrThrow({ where: { id: question.id } })).status).toBe('PENDING');
    const rejected = await controller.reject(question.id, reviewer, { reason: 'Đáp án sai', version: question.version + 1 });
    expect(rejected).toMatchObject({ status: 'DRAFT', reviewComment: 'Đáp án sai', reviewedById: reviewer.id });
  });

  it('does not reject a question that was already approved by someone else', async () => {
    const question = await pending(`Câu đã duyệt rồi ${suffix}`);
    await controller.approve(question.id, reviewer, { version: question.version });
    await expect(controller.reject(question.id, reviewer, { reason: 'Muộn rồi' })).rejects.toThrow(/chờ duyệt/);
    expect((await prisma.question.findUniqueOrThrow({ where: { id: question.id } })).status).toBe('APPROVED');
  });
});
