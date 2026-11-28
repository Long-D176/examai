import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Query, UnauthorizedException, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Prisma } from '@prisma/client';
import { hash } from 'argon2';
import { PrismaService } from '../../prisma/prisma.service';
import { CurrentUser } from '../../shared/auth.decorators';
import type { AuthUser } from '../../shared/auth.types';
import { OwnerCsrfGuard } from '../../shared/csrf.guard';
import { OwnerGuard } from '../../shared/owner.guard';
import { retryOnTransactionConflict } from '../../shared/transaction-conflict';
import { OwnerCreateUserDto, OwnerResetPasswordDto, OwnerRoleChangeDto, OwnerRoleChangePreviewDto, OwnerUpdateUserDto } from './dto';
import { RoleChangeService } from './role-change.service';
import { OwnerAuthService } from './owner-auth.service';

const userSelect = { id: true, email: true, displayName: true, role: true, status: true, updatedAt: true, mustChangePassword: true, studentProfile: true } satisfies Prisma.UserSelect;
@ApiTags('owner-users')
@Controller('owner')
@UseGuards(OwnerGuard, OwnerCsrfGuard)
export class OwnerUsersController {
  constructor(private readonly prisma: PrismaService, private readonly auth: OwnerAuthService, private readonly roles: RoleChangeService) {}

  @Post('users/:id/role-change/preview')
  previewRoleChange(@Param('id', ParseUUIDPipe) id: string, @Body() dto: OwnerRoleChangePreviewDto, @CurrentUser() actor: AuthUser) {
    return this.roles.preview(actor, id, dto);
  }
  @Post('users/:id/role-change')
  changeRole(@Param('id', ParseUUIDPipe) id: string, @Body() dto: OwnerRoleChangeDto, @CurrentUser() actor: AuthUser) {
    return this.roles.commit(actor, id, dto);
  }

  @Get('users')
  async list(@Query('search') search = '', @Query('role') role?: string, @Query('status') status?: string) {
    if (role && !['TECHNICIAN', 'LECTURER', 'STUDENT', 'OWNER'].includes(role)) throw new BadRequestException('Vai trò không hợp lệ');
    if (status && !['ACTIVE', 'LOCKED'].includes(status)) throw new BadRequestException('Trạng thái không hợp lệ');
    const where: Prisma.UserWhereInput = {
      ...(role ? { role: role as Prisma.EnumRoleFilter } : {}),
      ...(status ? { status: status as Prisma.EnumUserStatusFilter } : {}),
      OR: [{ email: { contains: search, mode: 'insensitive' } }, { displayName: { contains: search, mode: 'insensitive' } }],
    };
    return { items: await this.prisma.user.findMany({ where, select: userSelect, orderBy: { createdAt: 'desc' }, take: 200 }) };
  }
  @Get('lookups')
  async lookups() {
    return { courseSections: await this.prisma.courseSection.findMany({ select: { id: true, code: true, name: true }, orderBy: { code: 'asc' } }), administrativeClasses: await this.prisma.administrativeClass.findMany({ select: { id: true, code: true, name: true }, orderBy: { code: 'asc' } }), subjects: await this.prisma.subject.findMany({ select: { id: true, code: true, name: true }, orderBy: { code: 'asc' } }) };
  }
  @Get('audit')
  async audit(@Query('search') search = '') {
    return { items: await this.prisma.auditLog.findMany({ where: { entityType: { in: ['Người dùng', 'Giảng viên'] }, action: { contains: search, mode: 'insensitive' } }, include: { actor: { select: { displayName: true, email: true } } }, orderBy: { createdAt: 'desc' }, take: 200 }) };
  }
  @Post('users')
  async create(@Body() dto: OwnerCreateUserDto, @CurrentUser() actor: AuthUser) {
    if (!['TECHNICIAN', 'LECTURER', 'STUDENT'].includes(dto.role)) throw new ForbiddenException('Không được tạo Admin qua API');
    if (dto.role !== 'STUDENT' && (dto.studentCode || dto.administrativeClassId)) throw new BadRequestException('Hồ sơ chỉ dành cho thí sinh');
    if (dto.administrativeClassId && !dto.studentCode?.trim()) throw new BadRequestException('Cần mã sinh viên');
    const email = dto.email.trim().toLocaleLowerCase('vi');
    if (await this.prisma.user.findUnique({ where: { email }, select: { id: true } })) throw new ConflictException('Email đã tồn tại');
    if (dto.administrativeClassId && !(await this.prisma.administrativeClass.findUnique({ where: { id: dto.administrativeClassId }, select: { id: true } })))
      throw new NotFoundException('Không tìm thấy lớp hành chính');
    const studentCode = dto.studentCode?.trim().toUpperCase();
    if (studentCode && await this.prisma.studentProfile.findUnique({ where: { studentCode }, select: { userId: true } })) throw new ConflictException('Mã sinh viên đã tồn tại');
    const passwordHash = await hash(dto.password);
    return this.prisma.$transaction(async tx => {
      const user = await tx.user.create({ data: { email, displayName: dto.displayName.trim(), role: dto.role, passwordHash, mustChangePassword: true,
        ...(dto.role === 'STUDENT' && dto.studentCode ? { studentProfile: { create: { studentCode: studentCode!, administrativeClassId: dto.administrativeClassId || null } } } : {}),
      }, select: userSelect });
      await tx.auditLog.create({ data: { actorId: actor.id, action: 'Tạo tài khoản', entityType: 'Người dùng', entityId: user.id } });
      return user;
    });
  }
  @Patch('users/:id')
  async update(@Param('id') id: string, @Body() dto: OwnerUpdateUserDto, @CurrentUser() actor: AuthUser) {
    return this.mutate(id, actor, dto.totpCode, dto.status === 'LOCKED', async (tx) => {
      const user = await tx.user.update({ where: { id }, data: { status: dto.status, displayName: dto.displayName }, select: userSelect });
      if (dto.status === 'LOCKED') await tx.session.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date() } });
      await tx.auditLog.create({ data: { actorId: actor.id, action: dto.status === 'LOCKED' ? 'Khóa tài khoản' : dto.status === 'ACTIVE' ? 'Mở khóa tài khoản' : 'Cập nhật tài khoản', entityType: 'Người dùng', entityId: id } });
      return user;
    });
  }
  @Post('users/:id/reset-password')
  async reset(@Param('id') id: string, @Body() dto: OwnerResetPasswordDto, @CurrentUser() actor: AuthUser) {
    const passwordHash = await hash(dto.newPassword);
    return this.mutate(id, actor, dto.totpCode, true, async tx => {
      await tx.user.update({ where: { id }, data: { passwordHash, mustChangePassword: true } });
      await tx.session.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date() } });
      await tx.auditLog.create({ data: { actorId: actor.id, action: 'Đặt lại mật khẩu', entityType: 'Người dùng', entityId: id } });
      return { success: true };
    }, false);
  }
  private async mutate<T>(id: string, actor: AuthUser, code: string | undefined, sensitive: boolean, operation: (tx: Prisma.TransactionClient) => Promise<T>, locking = true) {
    return retryOnTransactionConflict(() => this.prisma.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(73421001)`;
      const target = await tx.user.findUnique({ where: { id } });
      if (!target) throw new NotFoundException('Không tìm thấy tài khoản');
      if (target.role === 'OWNER' || id === actor.id) throw new ForbiddenException('Không được sửa Admin');
      if (target.role === 'TECHNICIAN' && sensitive) {
        if (locking && target.status === 'ACTIVE' && await tx.user.count({ where: { role: 'TECHNICIAN', status: 'ACTIVE' } }) <= 1)
          throw new ConflictException('Không được khóa kỹ thuật viên hoạt động cuối cùng');
        if (!(await this.auth.consumeTotp(tx, actor.id, code ?? ''))) throw new UnauthorizedException('Mã TOTP không hợp lệ hoặc đã dùng');
      }
      return operation(tx);
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }));
  }
}
