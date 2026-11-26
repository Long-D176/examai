import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { expect, it, vi } from 'vitest';
import { QuestionsService } from './questions.service';
import { QuestionsController } from './questions.controller';
import { AiController } from '../ai/ai.controller';
import type { AuthUser } from '../../shared/auth.types';
const user = { id: 'lecturer', role: 'LECTURER', canReviewQuestions: false } as AuthUser;
function setup(assigned = true) {
  const prisma = {
    lecturerSubject: { findUnique: vi.fn().mockResolvedValue(assigned ? {} : null) },
    question: { findFirst: vi.fn().mockResolvedValue({ id: 'q', subjectId: 's', content: 'câu hỏi', options: [] }), findMany: vi.fn().mockResolvedValue([]) },
    aiGeneratedCandidate: { findFirst: vi.fn().mockResolvedValue({ payload: { question: 'nội dung đã sửa', options: ['mới'], answer: 0 }, acceptedQuestionId: 'accepted', job: { requestedSubjectId: 's' } }) },
  };
  const service = new QuestionsService(prisma as never);
  return { prisma, service, questions: new QuestionsController(service, prisma as never), ai: new AiController(prisma as never, service) };
}
it.each(['question', 'candidate'])('denies another subject for %s before reading the corpus', async kind => {
  const { questions, ai, prisma } = setup(false);
  await expect(kind === 'question' ? questions.similar('q', user) : ai.similar('c', user)).rejects.toBeInstanceOf(ForbiddenException);
  expect(prisma.question.findMany).not.toHaveBeenCalled();
});
it('uses edited candidate content and excludes its accepted question', async () => {
  const { ai, service, prisma } = setup(); const spy = vi.spyOn(service, 'similarTo');
  await ai.similar('c', user);
  expect(spy).toHaveBeenCalledWith({ id: 'accepted', content: 'nội dung đã sửa', correctOption: 'mới' }, 's', user);
  expect(prisma.aiGeneratedCandidate.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'c', job: { ownerId: 'lecturer' } } }));
  expect(prisma.question.findMany.mock.calls[0][0].where).toMatchObject({ subjectId: 's', id: { not: 'accepted' }, status: { not: 'ARCHIVED' }, OR: [{ ownerId: 'lecturer' }, { status: 'APPROVED' }] });
});
it('allows reviewers to compare pending questions but never private drafts', () => {
  const { service } = setup();
  expect(service.similarityVisibility({ ...user, canReviewQuestions: true })).toEqual({ OR: [{ ownerId: 'lecturer' }, { status: 'APPROVED' }, { status: 'PENDING' }] });
});
it('returns 404 for a candidate outside ownership', async () => {
  const { ai, prisma } = setup(); prisma.aiGeneratedCandidate.findFirst.mockResolvedValue(null);
  await expect(ai.similar('other', user)).rejects.toBeInstanceOf(NotFoundException);
});
