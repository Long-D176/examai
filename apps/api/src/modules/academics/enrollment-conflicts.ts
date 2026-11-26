import { ConflictException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

/** Mã lỗi ổn định để giao diện nhận ra và hỏi Admin xác nhận. */
export const SUBJECT_ENROLLMENT_CONFLICT = 'SUBJECT_ENROLLMENT_CONFLICT';

export interface EnrollmentConflict {
  studentId: string;
  studentName: string;
  studentCode: string | null;
  sectionId: string;
  sectionCode: string;
  existingSectionId: string;
  existingSectionCode: string;
  subjectName: string;
}

type Target = { studentId: string; sectionId: string };
type SectionInfo = { id: string; code: string; subjectId: string; semesterId: string; subject: { name: string } };

/**
 * Tìm các cặp (sinh viên, lớp học phần) sẽ khiến sinh viên đang học từ hai lớp học phần trở lên
 * của cùng một môn trong cùng học kỳ. Đây là cảnh báo cho Admin, không phải quy tắc cứng.
 *
 * `replaceExisting`: thao tác thay toàn bộ tập lớp của sinh viên (các đăng ký khác sẽ bị rút),
 * nên chỉ xét xung đột giữa các lớp trong chính yêu cầu.
 */
export async function findSubjectEnrollmentConflicts(
  tx: Prisma.TransactionClient,
  targets: Target[],
  options: { replaceExisting?: boolean } = {},
): Promise<EnrollmentConflict[]> {
  if (!targets.length) return [];
  const sectionSelect = { id: true, code: true, subjectId: true, semesterId: true, subject: { select: { name: true } } } as const;
  const targetSections: SectionInfo[] = await tx.courseSection.findMany({ where: { id: { in: [...new Set(targets.map((t) => t.sectionId))] } }, select: sectionSelect });
  const sectionById = new Map(targetSections.map((s) => [s.id, s]));

  // Mọi lớp học phần sinh viên sẽ đang học sau thao tác, gồm lớp cũ (nếu không bị thay thế) và lớp mới.
  const enrolledByStudent = new Map<string, Map<string, SectionInfo>>();
  const add = (studentId: string, section: SectionInfo) => {
    const map = enrolledByStudent.get(studentId) ?? new Map<string, SectionInfo>();
    map.set(section.id, section);
    enrolledByStudent.set(studentId, map);
  };
  if (!options.replaceExisting && targetSections.length) {
    const existing = await tx.enrollment.findMany({
      where: {
        studentId: { in: [...new Set(targets.map((t) => t.studentId))] },
        status: 'ENROLLED',
        section: { OR: targetSections.map((s) => ({ subjectId: s.subjectId, semesterId: s.semesterId })) },
      },
      select: { studentId: true, section: { select: sectionSelect } },
    });
    for (const item of existing) add(item.studentId, item.section);
  }
  for (const target of targets) {
    const section = sectionById.get(target.sectionId);
    if (section) add(target.studentId, section);
  }

  const raw: Omit<EnrollmentConflict, 'studentName' | 'studentCode'>[] = [];
  const seen = new Set<string>();
  for (const target of targets) {
    const section = sectionById.get(target.sectionId);
    if (!section) continue;
    for (const other of enrolledByStudent.get(target.studentId)?.values() ?? []) {
      if (other.id === section.id || other.subjectId !== section.subjectId || other.semesterId !== section.semesterId) continue;
      const pairKey = [target.studentId, ...[section.id, other.id].sort()].join(':');
      if (seen.has(pairKey)) continue;
      seen.add(pairKey);
      raw.push({ studentId: target.studentId, sectionId: section.id, sectionCode: section.code, existingSectionId: other.id, existingSectionCode: other.code, subjectName: section.subject.name });
    }
  }
  if (!raw.length) return [];
  const students = await tx.user.findMany({
    where: { id: { in: [...new Set(raw.map((c) => c.studentId))] } },
    select: { id: true, displayName: true, studentProfile: { select: { studentCode: true } } },
  });
  const studentById = new Map(students.map((s) => [s.id, s]));
  return raw.map((c) => ({ ...c, studentName: studentById.get(c.studentId)?.displayName ?? '', studentCode: studentById.get(c.studentId)?.studentProfile?.studentCode ?? null }));
}

/** Ném 409 kèm danh sách xung đột khi Admin chưa xác nhận. */
export function assertConflictsConfirmed(conflicts: EnrollmentConflict[], confirmed: boolean | undefined) {
  if (!conflicts.length || confirmed) return;
  const first = conflicts[0];
  const who = first.studentCode ? `${first.studentName} (${first.studentCode})` : first.studentName;
  const message = conflicts.length === 1
    ? `${who} đang học lớp ${first.existingSectionCode} của môn ${first.subjectName} trong cùng học kỳ. Xác nhận nếu vẫn muốn xếp vào lớp ${first.sectionCode}.`
    : `${conflicts.length} sinh viên sẽ học từ hai lớp học phần trở lên của cùng một môn trong cùng học kỳ. Xác nhận nếu vẫn muốn tiếp tục.`;
  throw new ConflictException({ code: SUBJECT_ENROLLMENT_CONFLICT, message, details: { conflicts } });
}

/** Phần ghi vào audit khi Admin đã xác nhận: chỉ định danh, không tên. */
export function conflictAuditDiff(conflicts: EnrollmentConflict[]) {
  return conflicts.length ? { confirmedSubjectConflicts: conflicts.map((c) => ({ studentId: c.studentId, sectionCode: c.sectionCode, existingSectionCode: c.existingSectionCode })) } : {};
}
