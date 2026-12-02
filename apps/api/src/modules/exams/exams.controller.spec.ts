import { ForbiddenException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { validateSync } from 'class-validator';
import type { AuthUser } from '../../shared/auth.types';
import { CreateExamDto, SelectionDto } from './dto';
import { ExamsController } from './exams.controller';

const open = Date.now() + 3_600_000;
const schedule = {
  subjectId: '11111111-1111-4111-8111-111111111111',
  semesterId: '22222222-2222-4222-8222-222222222222',
  title: 'Kỳ thi mẫu',
  opensAt: new Date(open).toISOString(),
  closesAt: new Date(open + 3_600_000).toISOString(),
  durationSeconds: 3_600,
  maxAttempts: 1,
};

const lecturer: AuthUser = {
  id: 'lecturer-1',
  email: 'lecturer@example.com',
  displayName: 'Giảng viên',
  role: 'LECTURER',
  canReviewQuestions: false,
};

const admin: AuthUser = {
  ...lecturer,
  id: 'admin-1',
  email: 'admin@example.com',
  displayName: 'Admin',
  role: 'TECHNICIAN',
};

function controller() {
  const prisma = {
    exam: { create: vi.fn().mockResolvedValue({ id: 'exam-1' }) },
    semester: { findUnique: vi.fn().mockResolvedValue({ id: schedule.semesterId, mappingVerified: true, name: 'Học kỳ kiểm thử', startsAt: new Date(open - 86_400_000), endsAt: new Date(open + 172_800_000) }) },
    courseSection: { findFirst: vi.fn().mockResolvedValue({ id: 'section-1' }) },
  };
  const questions = {
    ensureSubject: vi.fn().mockResolvedValue(undefined),
    ensureSubjectAccess: vi.fn().mockResolvedValue(undefined),
  };
  return {
    controller: new ExamsController(prisma as never, {} as never, questions as never),
    prisma,
    questions,
  };
}

describe('exam creation permissions', () => {
  it('giữ trần trọng số và chấp nhận tỷ lệ dùng kiểm tra biên half-up', () => {
    const dto = Object.assign(new SelectionDto(), { questionId: schedule.subjectId, weight: 1998 });
    const errors = validateSync(dto);
    expect(errors).toHaveLength(1);
    expect(errors[0].property).toBe('weight');
    expect(Object.keys(errors[0].constraints ?? {})).toEqual(['max']);
    for (const weight of [0.5, 999, 1000]) {
      dto.weight = weight;
      expect(validateSync(dto)).toEqual([]);
    }
  });
  it('accepts a legacy PostgreSQL semester UUID but still rejects malformed IDs', () => {
    const dto = Object.assign(new CreateExamDto(), { ...schedule, semesterId: 'ef09e66b-70d6-a69e-aa50-d3de5e86f81e', type: 'CLASS_BASED', mode: 'SYNCHRONOUS' });
    expect(validateSync(dto).find((error) => error.property === 'semesterId')).toBeUndefined();
    dto.semesterId = 'not-a-uuid';
    expect(validateSync(dto).find((error) => error.property === 'semesterId')).toBeDefined();
  });
  it('rejects subject assignment without a section in the requested semester', async () => {
    const subject = controller();
    subject.prisma.courseSection.findFirst.mockResolvedValue(null as never);
    await expect(subject.controller.create({ ...schedule, type: 'CLASS_BASED', mode: 'SYNCHRONOUS' }, lecturer)).rejects.toBeInstanceOf(ForbiddenException);
    expect(subject.prisma.exam.create).not.toHaveBeenCalled();
  });

  it('rejects unverified legacy semesters for new exams', async () => {
    const subject = controller();
    const semesterId = 'ef09e66b-70d6-a69e-aa50-d3de5e86f81e';
    subject.prisma.semester.findUnique.mockResolvedValue({ id: semesterId, mappingVerified: false });
    await expect(subject.controller.create({ ...schedule, semesterId, type: 'CENTRALIZED', mode: 'SYNCHRONOUS' }, admin)).rejects.toThrow('chưa được xác nhận');
    expect(subject.prisma.exam.create).not.toHaveBeenCalled();
  });
  it('rejects a centralized exam created by a lecturer regardless of schedule mode', async () => {
    const subject = controller();
    await expect(
      subject.controller.create({ ...schedule, type: 'CENTRALIZED', mode: 'ASYNCHRONOUS' }, lecturer),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(subject.prisma.exam.create).not.toHaveBeenCalled();
  });

  it('allows a lecturer to create a synchronous class-based exam', async () => {
    const subject = controller();
    await subject.controller.create(
      {
        ...schedule,
        type: 'CLASS_BASED',
        mode: 'SYNCHRONOUS',
      },
      lecturer,
    );
    expect(subject.questions.ensureSubjectAccess).toHaveBeenCalledWith(
      lecturer.id,
      schedule.subjectId,
    );
    expect(subject.prisma.exam.create).toHaveBeenCalledOnce();
  });

  it.each(['SYNCHRONOUS', 'ASYNCHRONOUS'] as const)(
    'allows an admin to create a centralized exam with %s scheduling',
    async (mode) => {
      const subject = controller();
      await subject.controller.create(
        {
          ...schedule,
          type: 'CENTRALIZED',
          mode,
          ...(mode === 'ASYNCHRONOUS' ? { closesAt: new Date(open + 86_400_000).toISOString() } : undefined),
        },
        admin,
      );
      expect(subject.questions.ensureSubject).toHaveBeenCalledWith(schedule.subjectId);
      expect(subject.prisma.exam.create).toHaveBeenCalledOnce();
    },
  );
});
