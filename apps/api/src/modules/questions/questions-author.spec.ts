import { BadRequestException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import type { AuthUser } from '../../shared/auth.types';
import { QuestionsController } from './questions.controller';

const user = { id: 'lecturer', role: 'LECTURER', canReviewQuestions: false } as AuthUser;
function setup() {
  const prisma = {
    exam: { findFirst: vi.fn().mockResolvedValue({ subjectId: 'exam-subject' }) },
    subject: { findMany: vi.fn().mockResolvedValue([]) },
    question: { count: vi.fn().mockResolvedValue(0), findMany: vi.fn().mockResolvedValue([]) },
    $transaction: (queries: Promise<unknown>[]) => Promise.all(queries),
  };
  return { prisma, controller: new QuestionsController({} as never, prisma as never) };
}
function list(controller: QuestionsController, author: string, actor = user, quality?: string) {
  return controller.list(actor, undefined, actor.role === 'TECHNICIAN' ? 'exam' : undefined, '1', '10', undefined, undefined, undefined, undefined, quality, author);
}
describe('lọc người tạo câu hỏi', () => {
  it.each([false, true])('giữ phạm vi môn và quyền đọc khi quyền duyệt là %s', async canReviewQuestions => {
    const { prisma, controller } = setup();
    await list(controller, '  NGUYỄN  ', { ...user, canReviewQuestions });
    const where = prisma.question.findMany.mock.calls[0][0].where;
    expect(where).toEqual({
      subject: { lecturerAssignments: { some: { lecturerId: user.id } } },
      OR: [{ ownerId: user.id }, { status: 'APPROVED' }, ...(canReviewQuestions ? [{ status: 'PENDING' }] : [])],
      owner: { OR: [
        { displayName: { contains: 'NGUYỄN', mode: 'insensitive' } },
        { email: { contains: 'NGUYỄN', mode: 'insensitive' } },
      ] },
    });
    expect(prisma.question.count.mock.calls[0][0]).toEqual({ where });
    expect(prisma.question.findMany.mock.calls[0][0].include.owner).toEqual({ select: { id: true, displayName: true } });
  });
  it('áp dụng author trước khi duyệt ứng viên chất lượng', async () => {
    const { prisma, controller } = setup();
    await list(controller, 'gv@example.local', user, 'MISSING_IMAGE');
    expect(prisma.question.findMany.mock.calls[0][0].where).toMatchObject({
      subject: { lecturerAssignments: { some: { lecturerId: user.id } } },
      owner: { OR: [{ displayName: { contains: 'gv@example.local', mode: 'insensitive' } }, { email: { contains: 'gv@example.local', mode: 'insensitive' } }] },
    });
  });
  it('giữ phạm vi đề tập trung của kỹ thuật viên', async () => {
    const { prisma, controller } = setup();
    await list(controller, 'GV', { ...user, role: 'TECHNICIAN' });
    expect(prisma.question.findMany.mock.calls[0][0].where).toMatchObject({ status: 'APPROVED', subjectId: 'exam-subject', owner: { OR: expect.any(Array) } });
  });
  it('bỏ qua khoảng trắng và chấp nhận đúng 100 ký tự', async () => {
    const { prisma, controller } = setup();
    await list(controller, '   ');
    expect(prisma.question.findMany.mock.calls[0][0].where).not.toHaveProperty('owner');
    await expect(list(controller, 'a'.repeat(100))).resolves.toBeDefined();
  });
  it.each(['a'.repeat(101), ['a', 'b'] as unknown as string])('từ chối author không hợp lệ trước khi đọc câu hỏi', async author => {
    const { prisma, controller } = setup();
    await expect(list(controller, author)).rejects.toBeInstanceOf(BadRequestException);
    await expect(list(controller, author)).rejects.toThrow('Tên giảng viên phải là chuỗi tối đa 100 ký tự');
    expect(prisma.question.findMany).not.toHaveBeenCalled();
  });
});
