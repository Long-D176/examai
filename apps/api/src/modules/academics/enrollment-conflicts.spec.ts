import { ConflictException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { AcademicsController } from './academics.controller';
import { assertConflictsConfirmed, conflictAuditDiff, findSubjectEnrollmentConflicts, SUBJECT_ENROLLMENT_CONFLICT } from './enrollment-conflicts';

const section = (id: string, code: string, subjectId = 'math', semesterId = 'hk1') => ({ id, code, subjectId, semesterId, subject: { name: subjectId === 'math' ? 'Toán' : 'Lý' } });
const A1 = section('a1', 'MATH-A1');
const A2 = section('a2', 'MATH-A2');
const A1_NEXT_TERM = section('a1-hk2', 'MATH-A1-HK2', 'math', 'hk2');
const P1 = section('p1', 'PHY-P1', 'physics');

function txWith(sections: ReturnType<typeof section>[], existing: Array<{ studentId: string; section: ReturnType<typeof section> }>) {
  return {
    courseSection: { findMany: vi.fn(async ({ where }: { where: { id: { in: string[] } } }) => sections.filter((s) => where.id.in.includes(s.id))) },
    enrollment: { findMany: vi.fn().mockResolvedValue(existing) },
    user: { findMany: vi.fn().mockResolvedValue([{ id: 'sv1', displayName: 'Nguyễn An', studentProfile: { studentCode: 'SV001' } }]) },
  };
}

describe('subject enrollment conflicts', () => {
  it('flags a student already enrolled in another section of the same subject and semester', async () => {
    const tx = txWith([A2], [{ studentId: 'sv1', section: A1 }]);
    const conflicts = await findSubjectEnrollmentConflicts(tx as never, [{ studentId: 'sv1', sectionId: 'a2' }]);
    expect(conflicts).toEqual([{ studentId: 'sv1', studentName: 'Nguyễn An', studentCode: 'SV001', sectionId: 'a2', sectionCode: 'MATH-A2', existingSectionId: 'a1', existingSectionCode: 'MATH-A1', subjectName: 'Toán' }]);
    expect(tx.enrollment.findMany.mock.calls[0][0].where.status).toBe('ENROLLED');
  });

  it('ignores re-saving the same section, other subjects and other semesters', async () => {
    const tx = txWith([A1], [{ studentId: 'sv1', section: A1 }, { studentId: 'sv1', section: P1 }, { studentId: 'sv1', section: A1_NEXT_TERM }]);
    expect(await findSubjectEnrollmentConflicts(tx as never, [{ studentId: 'sv1', sectionId: 'a1' }])).toEqual([]);
  });

  it('in replace mode only compares the requested sections and reports each pair once', async () => {
    const tx = txWith([A1, A2, P1], []);
    const conflicts = await findSubjectEnrollmentConflicts(tx as never, ['a1', 'a2', 'p1'].map((sectionId) => ({ studentId: 'sv1', sectionId })), { replaceExisting: true });
    expect(tx.enrollment.findMany).not.toHaveBeenCalled();
    expect(conflicts).toHaveLength(1);
    expect([conflicts[0].sectionCode, conflicts[0].existingSectionCode].sort()).toEqual(['MATH-A1', 'MATH-A2']);
  });

  it('requires confirmation and records only identifiers in audit', async () => {
    const tx = txWith([A2], [{ studentId: 'sv1', section: A1 }]);
    const conflicts = await findSubjectEnrollmentConflicts(tx as never, [{ studentId: 'sv1', sectionId: 'a2' }]);
    try {
      assertConflictsConfirmed(conflicts, false);
      throw new Error('expected conflict');
    } catch (error) {
      expect(error).toBeInstanceOf(ConflictException);
      const body = (error as ConflictException).getResponse() as { code: string; message: string; details: { conflicts: unknown[] } };
      expect(body.code).toBe(SUBJECT_ENROLLMENT_CONFLICT);
      expect(body.message).toContain('MATH-A1');
      expect(body.details.conflicts).toHaveLength(1);
    }
    expect(() => assertConflictsConfirmed(conflicts, true)).not.toThrow();
    expect(conflictAuditDiff(conflicts)).toEqual({ confirmedSubjectConflicts: [{ studentId: 'sv1', sectionCode: 'MATH-A2', existingSectionCode: 'MATH-A1' }] });
  });
});

describe('admin enrollment endpoint', () => {
  function controllerWith(existing: Array<{ studentId: string; section: ReturnType<typeof section> }>) {
    const tx = { ...txWith([A2], existing), enrollment: { findMany: vi.fn().mockResolvedValue(existing), upsert: vi.fn().mockResolvedValue({ sectionId: 'a2', studentId: 'sv1' }) }, auditLog: { create: vi.fn() } };
    const prisma = {
      courseSection: { findUnique: vi.fn().mockResolvedValue({ id: 'a2' }), findFirst: vi.fn().mockResolvedValue({ id: 'a2' }) },
      user: { findFirst: vi.fn().mockResolvedValue({ id: 'sv1' }) },
      $transaction: vi.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)),
    };
    return { controller: new AcademicsController(prisma as never), tx };
  }
  const admin = { id: 'admin-1', role: 'TECHNICIAN' } as never;

  it('does not write when the admin has not confirmed a conflict', async () => {
    const { controller, tx } = controllerWith([{ studentId: 'sv1', section: A1 }]);
    await expect(controller.setEnrollment('a2', { studentId: 'sv1', status: 'ENROLLED' }, admin)).rejects.toBeInstanceOf(ConflictException);
    expect(tx.enrollment.upsert).not.toHaveBeenCalled();
  });

  it('writes and audits the confirmed conflict', async () => {
    const { controller, tx } = controllerWith([{ studentId: 'sv1', section: A1 }]);
    await controller.setEnrollment('a2', { studentId: 'sv1', status: 'ENROLLED', confirmConflicts: true }, admin);
    expect(tx.enrollment.upsert).toHaveBeenCalled();
    expect(tx.auditLog.create.mock.calls[0][0].data.diff.confirmedSubjectConflicts).toHaveLength(1);
  });

  it('does not check conflicts when withdrawing', async () => {
    const { controller, tx } = controllerWith([{ studentId: 'sv1', section: A1 }]);
    await controller.setEnrollment('a2', { studentId: 'sv1', status: 'WITHDRAWN' }, admin);
    expect(tx.enrollment.findMany).not.toHaveBeenCalled();
    expect(tx.enrollment.upsert).toHaveBeenCalled();
  });
});
