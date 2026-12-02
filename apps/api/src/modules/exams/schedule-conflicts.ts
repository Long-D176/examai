import { recordAudit } from '../../shared/audit-log';
import { ConflictException } from '@nestjs/common';
import type { Exam, Prisma } from '@prisma/client';

type Window = Pick<Exam, 'opensAt' | 'closesAt'>;
type ScheduledExam = Window & Pick<Exam, 'id' | 'mode'>;
const examDetails = { id: true, title: true, mode: true, opensAt: true, closesAt: true } as const;

/** Lấy khóa trước truy vấn đầu tiên để snapshot Serializable thấy giao dịch vừa nhả khóa. */
export async function lockScheduleWrites(tx: Prisma.TransactionClient) {
  await tx.$executeRaw`LOCK TABLE "Exam" IN SHARE UPDATE EXCLUSIVE MODE`;
}

/** Hai khung [mở, đóng) chỉ giao nhau khi cả hai điều kiện đều nghiêm ngặt. */
export function overlappingWindow({ opensAt, closesAt }: Window) {
  return { opensAt: { lt: closesAt }, closesAt: { gt: opensAt } };
}

export function responsibleLecturers(
  exam: Pick<Exam, 'type' | 'authorId' | 'creatorId'>,
  sections: { lecturerId: string }[],
) {
  if (exam.type === 'CENTRALIZED') return exam.authorId ? [exam.authorId] : [];
  if (exam.type !== 'CLASS_BASED') return [];
  return [...new Set([exam.creatorId, ...sections.map((section) => section.lecturerId)])];
}

async function findScheduleConflicts(
  tx: Prisma.TransactionClient,
  exam: ScheduledExam,
  studentIds: string[],
  lecturerIds: string[],
) {
  const where = { id: { not: exam.id }, status: 'PUBLISHED' as const, ...overlappingWindow(exam) };
  const students = studentIds.length ? await tx.examCandidate.findMany({
    where: { studentId: { in: studentIds }, status: 'ELIGIBLE', exam: where },
    select: {
      studentId: true,
      student: { select: { displayName: true, studentProfile: { select: { studentCode: true } } } },
      exam: { select: examDetails },
    },
    orderBy: [{ studentId: 'asc' }, { examId: 'asc' }],
  }) : [];
  const lecturers = new Set(lecturerIds);
  const exams = lecturerIds.length ? await tx.exam.findMany({
    where: { ...where, OR: [
      { type: 'CENTRALIZED', authorId: { in: lecturerIds } },
      { type: 'CLASS_BASED', OR: [
        { creatorId: { in: lecturerIds } },
        { scopes: { some: { section: { lecturerId: { in: lecturerIds } } } } },
      ] },
    ] },
    select: { ...examDetails, type: true, authorId: true, creatorId: true, scopes: { select: { section: { select: { lecturerId: true } } } } },
    orderBy: { id: 'asc' },
  }) : [];
  const names = exams.length ? await tx.user.findMany({
    where: { id: { in: lecturerIds } }, select: { id: true, displayName: true },
  }) : [];
  const lecturerNames = new Map(names.map(({ id, displayName }) => [id, displayName]));
  return [
    ...students.map(({ studentId, student, exam: other }) => ({
      studentId, studentName: student.displayName, studentCode: student.studentProfile?.studentCode ?? null,
      exam: other,
    })),
    ...exams.flatMap(({ type, authorId, creatorId, scopes, ...other }) =>
      responsibleLecturers({ type, authorId, creatorId }, scopes.map(({ section }) => section))
        .filter((id) => lecturers.has(id))
        .map((lecturerId) => ({ lecturerId, lecturerName: lecturerNames.get(lecturerId) ?? '', exam: other }))),
  ];
}

export async function checkScheduleConflicts(
  tx: Prisma.TransactionClient,
  exam: ScheduledExam,
  actorId: string,
  confirmed: boolean | undefined,
  studentIds: string[],
  lecturerIds: string[] = [],
) {
  const conflicts = await findScheduleConflicts(tx, exam, studentIds, lecturerIds);
  if (!conflicts.length) return;
  if (!confirmed) {
    const hasStudent = conflicts.some((item) => 'studentId' in item);
    const hasLecturer = conflicts.some((item) => 'lecturerId' in item);
    const who = hasStudent && hasLecturer ? 'thí sinh và giảng viên' : hasStudent ? 'thí sinh' : 'giảng viên';
    const flexible = exam.mode === 'ASYNCHRONOUS' || conflicts.some((item) => item.exam.mode === 'ASYNCHRONOUS');
    throw new ConflictException({
      code: hasStudent ? 'EXAM_SCHEDULE_CONFLICT' : 'LECTURER_SCHEDULE_CONFLICT',
      message: `Có ${who} bị trùng lịch thi.${flexible ? ' Với lịch thi không đồng bộ, thí sinh vẫn có thể thi lần lượt trong thời gian cho phép.' : ''} Xác nhận nếu vẫn muốn tiếp tục.`,
      details: { conflicts },
    });
  }
  await recordAudit(tx, { data: {
    actorId, action: 'Xác nhận trùng lịch thi', entityType: 'Kỳ thi', entityId: exam.id,
    diff: {
      opensAt: exam.opensAt.toISOString(), closesAt: exam.closesAt.toISOString(),
      conflicts: conflicts.map((item) => ({
        ...('studentId' in item ? { studentId: item.studentId } : { lecturerId: item.lecturerId }),
        examId: item.exam.id, opensAt: item.exam.opensAt.toISOString(), closesAt: item.exam.closesAt.toISOString(),
      })),
    },
  } });
}
