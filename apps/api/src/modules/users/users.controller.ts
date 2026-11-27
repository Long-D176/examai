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
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Prisma } from '@prisma/client';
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
  TechnicianCreateUserDto,
  SetLecturerSubjectsDto,
  SetUserClassesDto,
  UpdateUserDto,
  ResetPasswordDto,
} from './dto';
import { TechnicianCreateGuard } from './technician-create.guard';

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
      await tx.auditLog.create({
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
  async list(
    @Query('search') search = '',
    @Query('role') role = '',
    @Query('status') status = '',
    @Query('classId') classId = '',
    @Query('page') pageValue = '1',
    @Query('pageSize') pageSizeValue = '10',
  ) {
    if (role && !['TECHNICIAN', 'LECTURER', 'STUDENT'].includes(role))
      throw new BadRequestException('Vai trò không hợp lệ');
    if (status && !['ACTIVE', 'LOCKED'].includes(status))
      throw new BadRequestException('Trạng thái không hợp lệ');
    const page = Math.max(1, Number.parseInt(pageValue, 10) || 1);
    const pageSize = Math.min(100, Math.max(1, Number.parseInt(pageSizeValue, 10) || 10));
    const where = {
      ...(search.trim()
        ? {
            OR: [
              { displayName: { contains: search.trim(), mode: 'insensitive' as const } },
              { email: { contains: search.trim(), mode: 'insensitive' as const } },
            ],
          }
        : {}),
      role: role ? role as 'TECHNICIAN' | 'LECTURER' | 'STUDENT' : { not: 'OWNER' as const },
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
    const [items, total] = await this.prisma.$transaction([
      this.prisma.user.findMany({
        where,
        select: {
          id: true,
          email: true,
          displayName: true,
          role: true,
          status: true,
          canReviewQuestions: true,
          createdAt: true,
          subjectAssignments: { select: { subject: true }, orderBy: { subject: { code: 'asc' } } },
          studentProfile: { include: { administrativeClass: true } },
          enrollments: { where: { status: 'ENROLLED' }, select: { section: { select: { id: true, name: true } } } },
          lecturedCourseSections: { select: { id: true, name: true } },
        },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.user.count({ where }),
    ]);
    return {
      items: items.map((item) => ({ ...item, memberships: item.enrollments.map((enrollment) => ({ class: enrollment.section })), lecturedClasses: item.lecturedCourseSections })),
      pagination: { page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) },
    };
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
      await tx.auditLog.create({ data: { actorId: actor.id, action: 'Cập nhật đăng ký học', entityType: 'Người dùng', entityId: id, ...(conflicts.length ? { diff: conflictAuditDiff(conflicts) } : {}) } });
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
    const lecturer = await this.prisma.user.findFirst({
      where: { id, role: 'LECTURER' },
      select: { id: true },
    });
    if (!lecturer) throw new NotFoundException('Không tìm thấy giảng viên');
    const subjectCount = await this.prisma.subject.count({ where: { id: { in: dto.subjectIds } } });
    if (subjectCount !== dto.subjectIds.length)
      throw new NotFoundException('Danh sách có môn học không hợp lệ');
    await this.prisma.$transaction(async (tx) => {
      await tx.lecturerSubject.deleteMany({ where: { lecturerId: id } });
      if (dto.subjectIds.length)
        await tx.lecturerSubject.createMany({
          data: dto.subjectIds.map((subjectId) => ({ lecturerId: id, subjectId })),
        });
      await tx.auditLog.create({
        data: {
          actorId: actor.id,
          action: 'Phân công môn học',
          entityType: 'Giảng viên',
          entityId: id,
        },
      });
    });
    return { success: true, count: dto.subjectIds.length };
  }

  @Post(':id/course-sections')
  @UseGuards(CsrfGuard)
  async assignCourseSections(
    @Param('id') id: string,
    @Body() dto: AssignLecturerSectionsDto,
    @CurrentUser() actor: AuthUser,
  ) {
    const lecturer = await this.prisma.user.findFirst({
      where: { id, role: 'LECTURER', status: 'ACTIVE' },
      select: { id: true, subjectAssignments: { select: { subjectId: true } } },
    });
    if (!lecturer) throw new NotFoundException('Không tìm thấy giảng viên hoạt động');
    const sections = await this.prisma.courseSection.findMany({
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
    await this.prisma.$transaction(async (tx) => {
      for (const section of changing) {
        await tx.courseSection.update({ where: { id: section.id }, data: { lecturerId: id } });
        await tx.auditLog.create({
          data: {
            actorId: actor.id,
            action: 'Phân công lớp học phần',
            entityType: 'Lớp học phần',
            entityId: section.id,
            diff: { lecturerId: { from: section.lecturerId, to: id } },
          },
        });
      }
    });
    return { success: true, count: changing.length };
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
    if (!isStudent && (dto.studentCode || dto.administrativeClassId))
      throw new BadRequestException('Mã sinh viên và lớp hành chính chỉ dành cho tài khoản thí sinh');
    if (isStudent && dto.administrativeClassId && !dto.studentCode?.trim())
      throw new BadRequestException('Cần nhập mã sinh viên khi gán lớp hành chính');
    if (dto.administrativeClassId && !(await this.prisma.administrativeClass.findUnique({ where: { id: dto.administrativeClassId }, select: { id: true } })))
      throw new NotFoundException('Không tìm thấy lớp hành chính');
    const studentCode = dto.studentCode?.trim().toUpperCase();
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
            ? { studentProfile: { create: { studentCode, administrativeClassId: dto.administrativeClassId || null } } }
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
      await tx.auditLog.create({
        data: {
          actorId: actor.id,
          action: 'Tạo tài khoản',
          entityType: 'Người dùng',
          entityId: result.id,
        },
      });
      return result;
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
    if (dto.canReviewQuestions) {
      const lecturer = await this.prisma.user.findFirst({
        where: { id, role: 'LECTURER' },
        select: { id: true },
      });
      if (!lecturer) throw new BadRequestException('Chỉ giảng viên mới được cấp quyền duyệt');
    }
    return retryOnTransactionConflict(() => this.prisma.$transaction(async (tx) => {
      // Serialize administrative status changes so concurrent locks cannot remove all admins.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(73421001)`;
      const target = await tx.user.findUnique({
        where: { id },
        select: { role: true, status: true },
      });
      if (!target) throw new NotFoundException('Không tìm thấy tài khoản');
      if (target.role !== 'LECTURER' && target.role !== 'STUDENT')
        throw new ForbiddenException('Không được sửa tài khoản kỹ thuật viên hoặc Admin');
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
      await tx.auditLog.create({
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
        },
      });
      return result;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }));
  }
}
