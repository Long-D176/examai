import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import type { AuthUser } from '../../shared/auth.types';
import { retryOnTransactionConflict } from '../../shared/transaction-conflict';
import { OwnerAuthService } from './owner-auth.service';

export type ManagedRole = 'TECHNICIAN' | 'LECTURER' | 'STUDENT';
export const MANAGED_ROLES: ManagedRole[] = ['TECHNICIAN', 'LECTURER', 'STUDENT'];

export type RoleChangeInput = {
  targetRole: ManagedRole;
  studentCode?: string;
  administrativeClassId?: string;
  subjectIds?: string[];
};
type Item = { id: string; label: string };
export type RoleChangeIssue = { code: string; message: string; items?: Item[]; count?: number };
export type RoleChangePreview = {
  user: { id: string; email: string; displayName: string; role: string; status: string; updatedAt: Date };
  targetRole: ManagedRole;
  blockers: RoleChangeIssue[];
  effects: RoleChangeIssue[];
  warnings: RoleChangeIssue[];
  canProceed: boolean;
};

const ROLE_LOCK = 73421001;
const label = (role: string) => ({ TECHNICIAN: 'Kỹ thuật viên', LECTURER: 'Giảng viên', STUDENT: 'Thí sinh', OWNER: 'Admin' })[role] ?? role;
const items = <T>(rows: T[], map: (row: T) => Item) => rows.slice(0, 20).map(map);

/**
 * Đổi vai trò tài khoản (docs/ROLE_SPLIT_PLAN.md §10). `collect` dùng chung cho xem trước và xác nhận,
 * nên bước xác nhận luôn kiểm tra lại đúng các điều kiện đã hiển thị, trong cùng giao dịch ghi.
 */
@Injectable()
export class RoleChangeService {
  constructor(private readonly prisma: PrismaService, private readonly auth: OwnerAuthService) {}

  preview(actor: AuthUser, id: string, input: RoleChangeInput) {
    return this.prisma.$transaction((tx) => this.collect(tx, actor, id, input), { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
  }

  async commit(actor: AuthUser, id: string, input: RoleChangeInput & { reason: string; expectedUpdatedAt: string; totpCode: string }) {
    const expected = new Date(input.expectedUpdatedAt);
    if (Number.isNaN(expected.getTime())) throw new BadRequestException('expectedUpdatedAt không hợp lệ');
    return retryOnTransactionConflict(() => this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${ROLE_LOCK})`;
      const preview = await this.collect(tx, actor, id, input);
      if (preview.user.updatedAt.getTime() !== expected.getTime())
        throw new ConflictException({ code: 'USER_CHANGED', message: 'Tài khoản đã thay đổi sau khi xem trước; hãy kiểm tra lại', details: preview });
      if (!preview.canProceed)
        throw new ConflictException({ code: 'ROLE_CHANGE_BLOCKED', message: 'Còn việc cần xử lý trước khi đổi vai trò', details: preview });
      if (!(await this.auth.consumeTotp(tx, actor.id, input.totpCode)))
        throw new UnauthorizedException('Mã TOTP không hợp lệ hoặc đã dùng');

      const now = new Date();
      const from = preview.user.role;
      const diff: Record<string, unknown> = { role: { from, to: input.targetRole }, reason: input.reason.trim() };
      if (from === 'STUDENT') {
        const enrolled = await tx.enrollment.findMany({ where: { studentId: id, status: 'ENROLLED' }, select: { sectionId: true } });
        await tx.enrollment.updateMany({ where: { studentId: id, status: 'ENROLLED' }, data: { status: 'WITHDRAWN', withdrawnAt: now } });
        diff.withdrawnEnrollments = enrolled.map((row) => row.sectionId);
      }
      if (from === 'LECTURER') {
        const subjects = await tx.lecturerSubject.findMany({ where: { lecturerId: id }, select: { subjectId: true } });
        await tx.lecturerSubject.deleteMany({ where: { lecturerId: id } });
        diff.removedSubjects = subjects.map((row) => row.subjectId);
      }
      if (input.targetRole === 'STUDENT') {
        const profile = await tx.studentProfile.findUnique({ where: { userId: id } });
        const studentCode = input.studentCode?.trim().toUpperCase();
        if (!profile) {
          await tx.studentProfile.create({ data: { userId: id, studentCode: studentCode!, administrativeClassId: input.administrativeClassId || null } });
          diff.createdStudentProfile = true;
        } else if (input.administrativeClassId !== undefined || (studentCode && studentCode !== profile.studentCode)) {
          await tx.studentProfile.update({ where: { userId: id }, data: {
            ...(studentCode ? { studentCode } : {}),
            ...(input.administrativeClassId !== undefined ? { administrativeClassId: input.administrativeClassId || null } : {}),
          } });
        }
      }
      if (input.targetRole === 'LECTURER' && input.subjectIds?.length) {
        await tx.lecturerSubject.createMany({ data: input.subjectIds.map((subjectId) => ({ lecturerId: id, subjectId })), skipDuplicates: true });
        diff.assignedSubjects = input.subjectIds;
      }
      const user = await tx.user.update({
        where: { id },
        data: { role: input.targetRole, canReviewQuestions: false },
        select: { id: true, email: true, displayName: true, role: true, status: true, updatedAt: true },
      });
      await tx.session.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: now } });
      await tx.auditLog.create({ data: { actorId: actor.id, action: 'Đổi vai trò', entityType: 'Người dùng', entityId: id, diff: diff as Prisma.InputJsonValue } });
      return { user, effects: preview.effects };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 20_000 }));
  }

  async collect(tx: Prisma.TransactionClient, actor: AuthUser, id: string, input: RoleChangeInput): Promise<RoleChangePreview> {
    if (!MANAGED_ROLES.includes(input.targetRole)) throw new ForbiddenException('Chỉ đổi giữa Kỹ thuật viên, Giảng viên và Thí sinh');
    if (id === actor.id) throw new ForbiddenException('Không được đổi vai trò của chính mình');
    const user = await tx.user.findUnique({
      where: { id },
      select: { id: true, email: true, displayName: true, role: true, status: true, updatedAt: true, studentProfile: true },
    });
    if (!user) throw new NotFoundException('Không tìm thấy tài khoản');
    if (user.role === 'OWNER') throw new ForbiddenException('Không được đổi vai trò của Admin');
    if (user.role === input.targetRole) throw new BadRequestException(`Tài khoản đã là ${label(user.role)}`);
    if (input.targetRole !== 'STUDENT' && (input.studentCode || input.administrativeClassId))
      throw new BadRequestException('Mã sinh viên và lớp hành chính chỉ dành cho vai trò Thí sinh');
    if (input.targetRole !== 'LECTURER' && input.subjectIds?.length)
      throw new BadRequestException('Phân công môn chỉ dành cho vai trò Giảng viên');

    const blockers: RoleChangeIssue[] = [];
    const effects: RoleChangeIssue[] = [];
    const warnings: RoleChangeIssue[] = [];
    const now = new Date();

    if (user.role === 'STUDENT') {
      const running = await tx.attempt.findMany({ where: { studentId: id, status: 'IN_PROGRESS' }, select: { id: true, exam: { select: { title: true } } } });
      if (running.length) blockers.push({ code: 'ATTEMPT_IN_PROGRESS', message: 'Đang có bài thi chưa nộp. Chờ thí sinh nộp hoặc hệ thống tự nộp.', items: items(running, (row) => ({ id: row.id, label: row.exam.title })) });
      const candidates = await tx.examCandidate.findMany({ where: { studentId: id, status: 'ELIGIBLE', exam: { status: 'PUBLISHED' } }, select: { exam: { select: { id: true, title: true } } } });
      if (candidates.length) blockers.push({ code: 'ACTIVE_CANDIDATE', message: 'Còn quyền dự thi ở kỳ thi chưa đóng. Kỹ thuật viên hoặc giảng viên cần thu hồi quyền dự thi trước.', items: items(candidates, (row) => ({ id: row.exam.id, label: row.exam.title })) });
      const enrolled = await tx.enrollment.findMany({ where: { studentId: id, status: 'ENROLLED' }, select: { section: { select: { id: true, code: true, name: true } } } });
      if (enrolled.length) effects.push({ code: 'WITHDRAW_ENROLLMENTS', message: 'Rút khỏi các lớp học phần đang học', count: enrolled.length, items: items(enrolled, (row) => ({ id: row.section.id, label: `${row.section.code} — ${row.section.name}` })) });
    }

    if (user.role === 'LECTURER') {
      const sections = await tx.courseSection.findMany({ where: { lecturerId: id, semester: { endsAt: { gt: now } } }, select: { id: true, code: true, name: true } });
      if (sections.length) blockers.push({ code: 'ACTIVE_SECTION', message: 'Đang phụ trách lớp học phần của học kỳ chưa kết thúc. Kỹ thuật viên cần đổi giảng viên phụ trách trước.', items: items(sections, (row) => ({ id: row.id, label: `${row.code} — ${row.name}` })) });
      const jobs = await tx.aiGenerationJob.count({ where: { ownerId: id, status: { in: ['PENDING', 'RUNNING'] } } });
      if (jobs) blockers.push({ code: 'ACTIVE_AI_JOB', message: 'Có tác vụ AI sinh câu hỏi đang chờ hoặc đang chạy.', count: jobs });
      const subjects = await tx.lecturerSubject.findMany({ where: { lecturerId: id }, select: { subject: { select: { id: true, code: true, name: true } } } });
      if (subjects.length) effects.push({ code: 'REMOVE_SUBJECTS', message: 'Xóa phân công môn học', count: subjects.length, items: items(subjects, (row) => ({ id: row.subject.id, label: `${row.subject.code} — ${row.subject.name}` })) });
      const reviewer = await tx.user.count({ where: { id, canReviewQuestions: true } });
      if (reviewer) effects.push({ code: 'REVOKE_REVIEWER', message: 'Thu hồi quyền duyệt câu hỏi', count: 1 });
      const pending = await tx.question.count({ where: { ownerId: id, status: 'PENDING' } });
      if (pending) warnings.push({ code: 'PENDING_QUESTIONS', message: 'Câu hỏi đang chờ duyệt vẫn giữ nguyên; người duyệt khác vẫn duyệt được.', count: pending });
    }

    if (user.role === 'LECTURER' || user.role === 'TECHNICIAN') {
      // Không lọc theo Exam.type: trường này cho phép null.
      const exams = await tx.exam.findMany({ where: { status: { in: ['DRAFT', 'PUBLISHED'] }, OR: [{ creatorId: id }, { authorId: id }] }, select: { id: true, title: true } });
      if (exams.length) blockers.push({ code: 'ACTIVE_EXAM', message: 'Đang tổ chức hoặc ra đề cho kỳ thi chưa đóng. Giao lại người ra đề hoặc đóng kỳ thi trước.', items: items(exams, (row) => ({ id: row.id, label: row.title })) });
    }

    if (user.role === 'TECHNICIAN' && user.status === 'ACTIVE') {
      const others = await tx.user.count({ where: { role: 'TECHNICIAN', status: 'ACTIVE', id: { not: id } } });
      if (!others) blockers.push({ code: 'LAST_TECHNICIAN', message: 'Đây là kỹ thuật viên hoạt động cuối cùng. Tạo hoặc mở khóa một kỹ thuật viên khác trước.' });
    }

    if (input.targetRole === 'STUDENT') {
      const code = input.studentCode?.trim().toUpperCase();
      if (!user.studentProfile && !code) throw new BadRequestException('Cần nhập mã sinh viên');
      if (code && code !== user.studentProfile?.studentCode) {
        const taken = await tx.studentProfile.findFirst({ where: { studentCode: code, userId: { not: id } }, select: { userId: true } });
        if (taken) blockers.push({ code: 'STUDENT_CODE_TAKEN', message: `Mã sinh viên ${code} đã thuộc tài khoản khác.` });
      }
      if (input.administrativeClassId && !(await tx.administrativeClass.findUnique({ where: { id: input.administrativeClassId }, select: { id: true } })))
        throw new NotFoundException('Không tìm thấy lớp hành chính');
      effects.push({ code: user.studentProfile ? 'REUSE_STUDENT_PROFILE' : 'CREATE_STUDENT_PROFILE', message: user.studentProfile ? `Dùng lại hồ sơ sinh viên cũ (mã ${user.studentProfile.studentCode ?? 'trống'})` : `Tạo hồ sơ sinh viên mã ${code}` });
    }
    if (input.targetRole === 'LECTURER' && input.subjectIds?.length) {
      const found = await tx.subject.count({ where: { id: { in: input.subjectIds } } });
      if (found !== new Set(input.subjectIds).size) throw new NotFoundException('Danh sách có môn học không hợp lệ');
      effects.push({ code: 'ASSIGN_SUBJECTS', message: 'Phân công môn học mới', count: input.subjectIds.length });
    }
    effects.push({ code: 'REVOKE_SESSIONS', message: 'Đăng xuất tài khoản khỏi mọi thiết bị' });

    const { studentProfile: _profile, ...summary } = user;
    return { user: summary, targetRole: input.targetRole, blockers, effects, warnings, canProceed: blockers.length === 0 };
  }
}
