import { recordAudit } from '../../shared/audit-log';
import { assertSubjectsExist, addLecturerSubjects } from './lecturer-subjects';
import {
  BadRequestException,
  Body,
  ConflictException,
  ForbiddenException,
  Controller,
  Get,
  NotFoundException,
  Param,
  Patch,
  Post,
  Put,
  Query,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { hash, verify } from 'argon2';
import { ApiQuery, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Prisma } from '@prisma/client';
import { isUUID } from 'class-validator';
import { PrismaService } from '../../prisma/prisma.service';
import { retryOnTransactionConflict } from '../../shared/transaction-conflict';
import { assertConflictsConfirmed, conflictAuditDiff, findSubjectEnrollmentConflicts } from '../academics/enrollment-conflicts';
import { CurrentUser, Roles } from '../../shared/auth.decorators';
import type { AuthUser } from '../../shared/auth.types';
import { AuthGuard } from '../../shared/auth.guard';
import { CsrfGuard } from '../../shared/csrf.guard';
import { RolesGuard } from '../../shared/roles.guard';
import {
  AssignLecturerSectionsDto,
  BulkClassesDto,
  BulkReviewDto,
  BulkSubjectsDto,
  TechnicianCreateUserDto,
  SetLecturerSubjectsDto,
  SetUserClassesDto,
  UpdateUserDto,
  ResetPasswordDto,
} from './dto';
import { TechnicianCreateGuard } from './technician-create.guard';
import { lecturerFilters } from './lecturer-filters';

const accountIdentity = {
  id: true, email: true, displayName: true, role: true, status: true,
  canReviewQuestions: true, createdAt: true,
} as const;
const accountRelations = {
  subjectAssignments: { select: { subject: { select: { id: true, code: true, name: true } } }, orderBy: { subject: { code: 'asc' } } },
  studentProfile: true,
  enrollments: { where: { status: 'ENROLLED' }, select: { section: { select: { id: true, name: true } } } },
  lecturedCourseSections: { select: { id: true, name: true } },
} as const;
const accountCounts = {
  subjectAssignments: true,
  lecturedCourseSections: true,
  enrollments: { where: { status: 'ENROLLED' } },
} as const;

function accountDetail(item: Prisma.UserGetPayload<{ select: typeof accountIdentity & typeof accountRelations }>) {
  return { ...item, memberships: item.enrollments.map(({ section }) => ({ class: section })), lecturedClasses: item.lecturedCourseSections };
}

type BulkResult = { updated: number; skipped: { id: string; reason: string }[] };
const missingSubject = 'Giảng viên chưa có môn phụ trách';

@ApiTags('users')
@Controller('users')
@UseGuards(AuthGuard, RolesGuard)
@Roles('TECHNICIAN')
export class UsersController {
  constructor(private readonly prisma: PrismaService) {}

  @Post(':id/reset-password')
  @Throttle({ default: { limit: 5, ttl: 60000 } })
  @UseGuards(CsrfGuard)
  async resetPassword(
    @Param('id') id: string,
    @Body() dto: ResetPasswordDto,
    @CurrentUser() actor: AuthUser,
  ) {
    const admin = await this.prisma.user.findUnique({ where: { id: actor.id } });
    if (!admin || !(await verify(admin.passwordHash, dto.currentPassword))) {
      throw new UnauthorizedException('Mật khẩu xác thực của Admin không đúng');
    }
    const passwordHash = await hash(dto.newPassword);
    await retryOnTransactionConflict(() => this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(73421001)`;
      const target = await tx.user.findUnique({ where: { id }, select: { role: true } });
      if (!target)
        throw new NotFoundException('Không tìm thấy tài khoản');
      if (target.role !== 'LECTURER' && target.role !== 'STUDENT')
        throw new ForbiddenException('Không được sửa tài khoản kỹ thuật viên hoặc Admin');
      await tx.user.update({ where: { id }, data: { passwordHash, mustChangePassword: true } });
      await tx.session.updateMany({
        where: { userId: id, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      await recordAudit(tx, {
        data: {
          actorId: actor.id,
          action: 'Đặt lại mật khẩu',
          entityType: 'Người dùng',
          entityId: id,
        },
      });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }));
    return { success: true };
  }

  @Get()
  @ApiQuery({ name: 'review', required: false, enum: ['on', 'off', 'nosubj'] })
  @ApiQuery({ name: 'subjectId', required: false, type: String, description: 'UUID môn phụ trách' })
  @ApiQuery({ name: 'view', required: false, enum: ['summary'] })
  async list(
    @Query('search') search = '',
    @Query('role') role = '',
    @Query('status') status = '',
    @Query('classId') classId = '',
    @Query('review') review = '',
    @Query('subjectId') subjectId = '',
    @Query('view') view = '',
    @Query('page') pageValue = '1',
    @Query('pageSize') pageSizeValue = '10',
  ) {
    if (role && !['TECHNICIAN', 'LECTURER', 'STUDENT'].includes(role))
      throw new BadRequestException('Vai trò không hợp lệ');
    if (status && !['ACTIVE', 'LOCKED'].includes(status))
      throw new BadRequestException('Trạng thái không hợp lệ');
    if (view && view !== 'summary') throw new BadRequestException('Kiểu danh sách không hợp lệ');
    const page = Math.max(1, Number.parseInt(pageValue, 10) || 1);
    const pageSize = Math.min(100, Math.max(1, Number.parseInt(pageSizeValue, 10) || 10));
    const where: Prisma.UserWhereInput = {
      ...(search.trim()
        ? {
            OR: [
              { displayName: { contains: search.trim(), mode: 'insensitive' as const } },
              { email: { contains: search.trim(), mode: 'insensitive' as const } },
            ],
          }
        : {}),
      role: role ? role as 'TECHNICIAN' | 'LECTURER' | 'STUDENT' : { not: 'OWNER' },
      ...lecturerFilters(role, review, subjectId),
      ...(status ? { status: status as 'ACTIVE' | 'LOCKED' } : {}),
      ...(classId
        ? {
            AND: [
              {
                OR: [
                  { enrollments: { some: { sectionId: classId, status: 'ENROLLED' as const } } },
                  { lecturedCourseSections: { some: { id: classId } } },
                ],
              },
            ],
          }
        : {}),
    };
    const window = { where, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }] as Prisma.UserOrderByWithRelationInput[], skip: (page - 1) * pageSize, take: pageSize };
    const totalQuery = this.prisma.user.count({ where });
    if (view === 'summary') {
      const [rows, total] = await this.prisma.$transaction([
        this.prisma.user.findMany({ ...window, select: { ...accountIdentity, studentProfile: { select: { studentCode: true } }, _count: { select: accountCounts } } }),
        totalQuery,
      ]);
      return {
        items: rows.map(({ _count, studentProfile, ...item }) => ({
          ...item,
          ...(item.role === 'LECTURER' ? { subjectCount: _count.subjectAssignments, sectionCount: _count.lecturedCourseSections } : {}),
          ...(item.role === 'STUDENT' ? { studentCode: studentProfile?.studentCode ?? null, sectionCount: _count.enrollments } : {}),
        })),
        pagination: { page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) },
      };
    }
    const [items, total] = await this.prisma.$transaction([
      this.prisma.user.findMany({ ...window, select: { ...accountIdentity, ...accountRelations } }), totalQuery,
    ]);
    return {
      items: items.map((item) => ({
        ...accountDetail(item),
        ...(item.role === 'LECTURER' ? { subjectCount: item.subjectAssignments.length, sectionCount: item.lecturedCourseSections.length } : {}),
        ...(item.role === 'STUDENT' ? { studentCode: item.studentProfile?.studentCode ?? null, sectionCount: item.enrollments.length } : {}),
      })),
      pagination: { page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) },
    };
  }

  @Get(':id/detail')
  async detail(@Param('id') id: string) {
    if (!isUUID(id, '4')) throw new NotFoundException('Không tìm thấy tài khoản');
    const item = await this.prisma.user.findFirst({
      where: { id, role: { not: 'OWNER' } },
      select: { ...accountIdentity, ...accountRelations },
    });
    if (!item) throw new NotFoundException('Không tìm thấy tài khoản');
    return accountDetail(item);
  }

  @Post('bulk/review')
  @UseGuards(CsrfGuard)
  async bulkReview(@Body() dto: BulkReviewDto, @CurrentUser() actor: AuthUser) {
    return retryOnTransactionConflict(() => this.prisma.$transaction(async (tx) => {
      const users = await tx.user.findMany({
        where: { id: { in: dto.userIds }, role: 'LECTURER' },
        select: { id: true, canReviewQuestions: true, _count: { select: { subjectAssignments: true } } },
      });
      const byId = new Map(users.map((user) => [user.id, user]));
      const result: BulkResult = { updated: 0, skipped: [] };
      for (const id of dto.userIds) {
        const user = byId.get(id);
        const reason = !user ? 'Không tìm thấy giảng viên'
          : dto.canReviewQuestions && !user._count.subjectAssignments ? missingSubject
          : user.canReviewQuestions === dto.canReviewQuestions ? 'Quyền duyệt đã ở trạng thái yêu cầu' : '';
        if (reason) {
          result.skipped.push({ id, reason });
          continue;
        }
        await tx.user.update({ where: { id }, data: { canReviewQuestions: dto.canReviewQuestions } });
        await recordAudit(tx, { data: {
          actorId: actor.id, entityType: 'Người dùng', entityId: id,
          action: dto.canReviewQuestions ? 'Cấp quyền duyệt câu hỏi' : 'Thu quyền duyệt câu hỏi',
          diff: { canReviewQuestions: { from: !dto.canReviewQuestions, to: dto.canReviewQuestions } },
        } });
        result.updated++;
      }
      return result;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }));
  }

  @Post('bulk/subjects')
  @UseGuards(CsrfGuard)
  async bulkSubjects(@Body() dto: BulkSubjectsDto, @CurrentUser() actor: AuthUser) {
    return retryOnTransactionConflict(() => this.prisma.$transaction(async (tx) => {
      const subjectIds = await assertSubjectsExist(tx, dto.subjectIds);
      const users = await tx.user.findMany({
        where: { id: { in: dto.userIds }, role: 'LECTURER' },
        select: { id: true, subjectAssignments: { select: { subjectId: true } } },
      });
      const byId = new Map(users.map((user) => [user.id, new Set(user.subjectAssignments.map(({ subjectId }) => subjectId))]));
      const result: BulkResult = { updated: 0, skipped: [] };
      const additions = dto.userIds.flatMap((id) => {
        const current = byId.get(id);
        const missing = current ? subjectIds.filter((subjectId) => !current.has(subjectId)) : [];
        if (!missing.length) result.skipped.push({ id, reason: current ? 'Đã có các môn được chọn' : 'Không tìm thấy giảng viên' });
        return missing.length ? [{ id, subjectIds: missing }] : [];
      });
      if (additions.length) {
        await tx.lecturerSubject.createMany({
          data: additions.flatMap(({ id, subjectIds }) => subjectIds.map((subjectId) => ({ lecturerId: id, subjectId }))),
          skipDuplicates: true,
        });
      }
      for (const { id, subjectIds } of additions) {
        await recordAudit(tx, { data: {
          actorId: actor.id, entityType: 'Giảng viên', entityId: id,
          action: 'Thêm môn phụ trách', diff: { subjectIds },
        } });
      }
      return { ...result, updated: additions.length };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }));
  }

  @Post('bulk/classes')
  @UseGuards(CsrfGuard)
  async bulkClasses(@Body() dto: BulkClassesDto, @CurrentUser() actor: AuthUser) {
    return retryOnTransactionConflict(() => this.prisma.$transaction(async (tx) => {
      const classCount = await tx.courseSection.count({ where: { id: { in: dto.classIds } } });
      if (classCount !== dto.classIds.length) throw new NotFoundException('Danh sách có lớp học phần không hợp lệ');
      const students = await tx.user.findMany({
        where: { id: { in: dto.userIds }, role: 'STUDENT', status: 'ACTIVE' },
        select: { id: true, enrollments: { where: { status: 'ENROLLED', sectionId: { in: dto.classIds } }, select: { sectionId: true } } },
      });
      const byId = new Map(students.map((student) => [student.id, new Set(student.enrollments.map(({ sectionId }) => sectionId))]));
      const result: BulkResult = { updated: 0, skipped: [] };
      const additions = dto.userIds.flatMap((id) => {
        const current = byId.get(id);
        const missing = current ? dto.classIds.filter((sectionId) => !current.has(sectionId)) : [];
        if (!missing.length) result.skipped.push({ id, reason: current ? 'Đã đăng ký các lớp được chọn' : 'Không tìm thấy tài khoản sinh viên hoạt động' });
        return missing.length ? [{ id, sectionIds: missing }] : [];
      });
      const targets = additions.flatMap(({ id, sectionIds }) => sectionIds.map((sectionId) => ({ studentId: id, sectionId })));
      const conflicts = await findSubjectEnrollmentConflicts(tx, targets);
      assertConflictsConfirmed(conflicts, dto.confirmConflicts);
      if (targets.length) {
        const where = { OR: dto.classIds.map((sectionId) => ({
          sectionId, studentId: { in: targets.filter((target) => target.sectionId === sectionId).map(({ studentId }) => studentId) },
        })) };
        const existing = await tx.enrollment.findMany({ where, select: { studentId: true, sectionId: true } });
        const existingKeys = new Set(existing.map(({ studentId, sectionId }) => `${studentId}:${sectionId}`));
        await tx.enrollment.updateMany({ where, data: { status: 'ENROLLED', withdrawnAt: null } });
        await tx.enrollment.createMany({
          data: targets.filter(({ studentId, sectionId }) => !existingKeys.has(`${studentId}:${sectionId}`)),
        });
      }
      for (const { id, sectionIds } of additions) {
        await recordAudit(tx, { data: {
          actorId: actor.id, entityType: 'Người dùng', entityId: id,
          action: 'Cập nhật đăng ký học', diff: { sectionIds, ...conflictAuditDiff(conflicts.filter((conflict) => conflict.studentId === id)) },
        } });
      }
      return { ...result, updated: additions.length };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }));
  }

  /** @deprecated Giao diện Admin xếp lớp tại Lớp học phần (`/course-sections/:id/enrollments`). */
  @Put(':id/classes')
  @UseGuards(CsrfGuard)
  async setClasses(
    @Param('id') id: string,
    @Body() dto: SetUserClassesDto,
    @CurrentUser() actor: AuthUser,
  ) {
    const student = await this.prisma.user.findFirst({ where: { id, role: 'STUDENT' } });
    if (!student) throw new NotFoundException('Chỉ có thể gán lớp cho tài khoản thí sinh');
    const classCount = await this.prisma.courseSection.count({ where: { id: { in: dto.classIds } } });
    if (classCount !== dto.classIds.length)
      throw new NotFoundException('Danh sách có lớp học không hợp lệ');
    await retryOnTransactionConflict(() => this.prisma.$transaction(async (tx) => {
      // Thay toàn bộ tập lớp: lớp cũ ngoài danh sách sẽ bị rút, nên chỉ xét trùng môn giữa các lớp được chọn.
      const conflicts = await findSubjectEnrollmentConflicts(tx, dto.classIds.map((sectionId) => ({ studentId: id, sectionId })), { replaceExisting: true });
      assertConflictsConfirmed(conflicts, dto.confirmConflicts);
      await tx.enrollment.updateMany({ where: { studentId: id, sectionId: { notIn: dto.classIds }, status: 'ENROLLED' }, data: { status: 'WITHDRAWN', withdrawnAt: new Date() } });
      for (const sectionId of dto.classIds) await tx.enrollment.upsert({ where: { sectionId_studentId: { sectionId, studentId: id } }, create: { sectionId, studentId: id }, update: { status: 'ENROLLED', withdrawnAt: null } });
      await recordAudit(tx, { data: { actorId: actor.id, action: 'Cập nhật đăng ký học', entityType: 'Người dùng', entityId: id, ...(conflicts.length ? { diff: conflictAuditDiff(conflicts) } : {}) } });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }));
    return { success: true, count: dto.classIds.length };
  }

  @Put(':id/subjects')
  @UseGuards(CsrfGuard)
  async setSubjects(
    @Param('id') id: string,
    @Body() dto: SetLecturerSubjectsDto,
    @CurrentUser() actor: AuthUser,
  ) {
    const reviewDisabled = await retryOnTransactionConflict(() => this.prisma.$transaction(async (tx) => {
      const lecturer = await tx.user.findFirst({
        where: { id, role: 'LECTURER' },
        select: { canReviewQuestions: true, subjectAssignments: { where: { subjectId: { notIn: dto.subjectIds } }, select: { subjectId: true } } },
      });
      if (!lecturer) throw new NotFoundException('Không tìm thấy giảng viên');
      const subjectCount = await tx.subject.count({ where: { id: { in: dto.subjectIds } } });
      if (subjectCount !== dto.subjectIds.length)
        throw new NotFoundException('Danh sách có môn học không hợp lệ');
      const sections = await tx.courseSection.findMany({
        where: { lecturerId: id, subjectId: { in: lecturer.subjectAssignments.map(({ subjectId }) => subjectId) } },
        select: { code: true, _count: { select: { scopes: true } } },
      });
      const locked = sections.filter((section) => section._count.scopes > 0);
      if (locked.length) throw new ConflictException(`Lớp đã được gán vào kỳ thi, không thể đổi giảng viên: ${locked.map(({ code }) => code).join(', ')}`);
      if (sections.length) throw new ConflictException(`Hãy chuyển giảng viên phụ trách các lớp sau trước khi bỏ môn: ${sections.map(({ code }) => code).join(', ')}`);
      await tx.lecturerSubject.deleteMany({ where: { lecturerId: id, subjectId: { notIn: dto.subjectIds } } });
      await addLecturerSubjects(tx, id, dto.subjectIds);
      const autoDisabled = !dto.subjectIds.length && lecturer.canReviewQuestions;
      if (autoDisabled) await tx.user.update({ where: { id }, data: { canReviewQuestions: false } });
      await recordAudit(tx, {
        data: {
          actorId: actor.id,
          action: 'Phân công môn học',
          entityType: 'Giảng viên',
          entityId: id,
          diff: {
            subjectIds: dto.subjectIds,
            ...(autoDisabled ? { canReviewQuestions: { from: true, to: false } } : {}),
          },
        },
      });
      return autoDisabled;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }));
    return { success: true, count: dto.subjectIds.length, reviewDisabled };
  }

  @Post(':id/course-sections')
  @UseGuards(CsrfGuard)
  async assignCourseSections(
    @Param('id') id: string,
    @Body() dto: AssignLecturerSectionsDto,
    @CurrentUser() actor: AuthUser,
  ) {
    const count = await retryOnTransactionConflict(() => this.prisma.$transaction(async (tx) => {
      const lecturer = await tx.user.findFirst({
        where: { id, role: 'LECTURER', status: 'ACTIVE' },
        select: { id: true, subjectAssignments: { select: { subjectId: true } } },
      });
      if (!lecturer) throw new NotFoundException('Không tìm thấy giảng viên hoạt động');
      const sections = await tx.courseSection.findMany({
        where: { id: { in: dto.sectionIds } },
        select: { id: true, code: true, subjectId: true, lecturerId: true, _count: { select: { scopes: true } } },
      });
      if (sections.length !== dto.sectionIds.length)
        throw new NotFoundException('Danh sách có lớp học phần không hợp lệ');
      const assigned = new Set(lecturer.subjectAssignments.map((item) => item.subjectId));
      const unassigned = sections.filter((item) => !assigned.has(item.subjectId));
      if (unassigned.length)
        throw new BadRequestException(`Giảng viên chưa được phân công môn của lớp: ${unassigned.map((item) => item.code).join(', ')}`);
      const changing = sections.filter((item) => item.lecturerId !== id);
      // Cùng quy tắc với PATCH /course-sections/:id: lớp đã gắn kỳ thi không đổi người phụ trách.
      const locked = changing.filter((item) => item._count.scopes > 0);
      if (locked.length)
        throw new ConflictException(`Lớp đã được gán vào kỳ thi, không thể đổi giảng viên: ${locked.map((item) => item.code).join(', ')}`);
      for (const section of changing) {
        await tx.courseSection.update({ where: { id: section.id }, data: { lecturerId: id } });
        await recordAudit(tx, {
          data: {
            actorId: actor.id,
            action: 'Phân công lớp học phần',
            entityType: 'Lớp học phần',
            entityId: section.id,
            diff: { lecturerId: { from: section.lecturerId, to: id } },
          },
        });
      }
      return changing.length;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }));
    return { success: true, count };
  }

  @Post()
  @UseGuards(CsrfGuard, TechnicianCreateGuard)
  async create(@Body() dto: TechnicianCreateUserDto, @CurrentUser() actor: AuthUser) {
    if (dto.role !== 'LECTURER' && dto.role !== 'STUDENT')
      throw new ForbiddenException('Kỹ thuật viên chỉ được tạo giảng viên hoặc thí sinh');
    const email = dto.email.trim().toLocaleLowerCase('vi');
    if (await this.prisma.user.findUnique({ where: { email } }))
      throw new ConflictException('Email đã tồn tại');
    const isStudent = dto.role === 'STUDENT';
    if (!isStudent && dto.studentCode)
      throw new BadRequestException('Mã sinh viên chỉ dành cho tài khoản thí sinh');
    const studentCode = dto.studentCode?.trim().toUpperCase();
    if (dto.subjectIds?.length && dto.role !== 'LECTURER') throw new BadRequestException('Môn phụ trách chỉ dành cho giảng viên');
    const subjectIds = await assertSubjectsExist(this.prisma, dto.subjectIds ?? []);
    const passwordHash = await hash(dto.password);
    return this.prisma.$transaction(async (tx) => {
      const result = await tx.user.create({
        data: {
          email,
          displayName: dto.displayName.trim(),
          passwordHash,
          mustChangePassword: true,
          role: dto.role,
          ...(isStudent && studentCode
            ? { studentProfile: { create: { studentCode } } }
            : {}),
        },
        select: {
          id: true,
          email: true,
          displayName: true,
          role: true,
          status: true,
          canReviewQuestions: true,
        },
      });
      const subjectCount = await addLecturerSubjects(tx, result.id, subjectIds);
      await recordAudit(tx, {
        data: {
          actorId: actor.id,
          action: 'Tạo tài khoản', ...(subjectIds.length ? { diff: { subjectIds } } : {}),
          entityType: 'Người dùng',
          entityId: result.id,
        },
      });
      return { ...result, subjectCount };
    });
  }

  @Patch(':id')
  @UseGuards(CsrfGuard)
  async update(
    @Param('id') id: string,
    @Body() dto: UpdateUserDto,
    @CurrentUser() currentUser: AuthUser,
  ) {
    const editable = await this.prisma.user.findUnique({ where: { id }, select: { role: true } });
    if (editable && editable.role !== 'LECTURER' && editable.role !== 'STUDENT')
      throw new ForbiddenException('Không được sửa tài khoản kỹ thuật viên hoặc Admin');
    return retryOnTransactionConflict(() => this.prisma.$transaction(async (tx) => {
      // Serialize administrative status changes so concurrent locks cannot remove all admins.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(73421001)`;
      const target = await tx.user.findUnique({
        where: { id },
        select: { role: true, canReviewQuestions: true, _count: { select: { subjectAssignments: true } } },
      });
      if (!target) throw new NotFoundException('Không tìm thấy tài khoản');
      if (target.role !== 'LECTURER' && target.role !== 'STUDENT')
        throw new ForbiddenException('Không được sửa tài khoản kỹ thuật viên hoặc Admin');
      if (dto.canReviewQuestions && target.role !== 'LECTURER')
        throw new BadRequestException('Chỉ giảng viên mới được cấp quyền duyệt');
      if (dto.canReviewQuestions && !target._count.subjectAssignments)
        throw new BadRequestException(missingSubject);
      const result = await tx.user.update({
        where: { id },
        data: dto,
        select: {
          id: true,
          email: true,
          displayName: true,
          role: true,
          status: true,
          canReviewQuestions: true,
        },
      });
      if (dto.status === 'LOCKED') {
        await tx.session.updateMany({
          where: { userId: id, revokedAt: null },
          data: { revokedAt: new Date() },
        });
      }
      await recordAudit(tx, {
        data: {
          actorId: currentUser.id,
          action:
            dto.status === 'LOCKED'
              ? 'Khóa tài khoản'
              : dto.status === 'ACTIVE'
                ? 'Mở khóa tài khoản'
                : 'Cập nhật tài khoản',
          entityType: 'Người dùng',
          entityId: id,
          ...(dto.canReviewQuestions !== undefined ? { diff: { canReviewQuestions: { from: target.canReviewQuestions, to: dto.canReviewQuestions } } } : {}),
        },
      });
      return result;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }));
  }
}
