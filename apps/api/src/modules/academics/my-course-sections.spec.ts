import { describe, expect, it, vi } from 'vitest';
import { AcademicsController } from './academics.controller';

const student = { id: 'student-1', role: 'STUDENT' } as const;

describe('student course sections', () => {
  it('scopes enrollments to the signed-in student', async () => {
    const findMany = vi.fn().mockResolvedValue([]);
    const controller = new AcademicsController({ enrollment: { findMany } } as never);
    await controller.myCourseSections(student as never);
    expect(findMany.mock.calls[0][0].where).toEqual({ studentId: student.id });
  });

  it('rejects exam lookup for a class without an enrollment', async () => {
    const examFindMany = vi.fn();
    const controller = new AcademicsController({ enrollment: { findUnique: vi.fn().mockResolvedValue(null) }, exam: { findMany: examFindMany } } as never);
    await expect(controller.myCourseSectionExams('class-1', student as never)).rejects.toThrow('Không tìm thấy lớp học phần');
    expect(examFindMany).not.toHaveBeenCalled();
  });

  it('requires both class scope and candidate or own attempt', async () => {
    const examFindMany = vi.fn().mockResolvedValue([]);
    const controller = new AcademicsController({ enrollment: { findUnique: vi.fn().mockResolvedValue({ sectionId: 'class-1' }) }, exam: { findMany: examFindMany } } as never);
    await controller.myCourseSectionExams('class-1', student as never);
    expect(examFindMany.mock.calls[0][0].where).toEqual({
      scopes: { some: { sectionId: 'class-1' } },
      OR: [
        { status: 'PUBLISHED', candidates: { some: { studentId: student.id } } },
        { attempts: { some: { studentId: student.id } } },
      ],
    });
  });
});
