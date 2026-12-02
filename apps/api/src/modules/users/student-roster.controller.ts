import { recordAudit } from '../../shared/audit-log';
import { Body, Controller, Get, Post, Query, Res, StreamableFile, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiConsumes, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import type { AuthUser } from '../../shared/auth.types';
import { downloadHeaders, renderTable } from '../../shared/documents/write';
import { Prisma } from '@prisma/client';
import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import { PrismaService } from '../../prisma/prisma.service';
import { CurrentUser, Roles } from '../../shared/auth.decorators';
import { AuthGuard } from '../../shared/auth.guard';
import { CsrfGuard } from '../../shared/csrf.guard';
import { RolesGuard } from '../../shared/roles.guard';
import { AccountImportService } from './account-import.service';
import { lecturerFilters } from './lecturer-filters';
import { ImportOptionsDto, CommitImportDto, TemplateQueryDto } from './account-import.dto';
export { parseRoleOverrides } from './account-import.dto';
class ExportUsersQueryDto {
  @IsIn(['pdf', 'docx', 'csv', 'xlsx']) format!: 'pdf' | 'docx' | 'csv' | 'xlsx';
  @IsOptional() @IsIn(['', 'TECHNICIAN', 'LECTURER', 'STUDENT']) role?: string;
  @IsOptional() @IsIn(['', 'ACTIVE', 'LOCKED']) status?: string;
  @IsOptional() @IsString() @MaxLength(100) search?: string;
  @IsOptional() @IsString() classId?: string;
  @IsOptional() @IsString() review?: string;
  @IsOptional() @IsString() subjectId?: string;
}

const ROLE_LABEL: Record<string, string> = { TECHNICIAN: 'Quản trị viên', LECTURER: 'Giảng viên', STUDENT: 'Sinh viên' };
@ApiTags('users')
@Controller()
@UseGuards(AuthGuard, RolesGuard)
@Roles('TECHNICIAN')
export class StudentRosterController {
  constructor(private readonly prisma: PrismaService, private readonly importer: AccountImportService) {}
  @Post('admin/students/import/preview') @UseGuards(CsrfGuard) @ApiConsumes('multipart/form-data')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: Number(process.env.MAX_UPLOAD_BYTES ?? 10_485_760) } }))
  preview(@UploadedFile() file: Express.Multer.File, @Body() options: ImportOptionsDto) {
    return this.importer.preview(file, options);
  }
  @Post('admin/students/import/commit') @UseGuards(CsrfGuard)
  commit(@Body() dto: CommitImportDto, @CurrentUser() actor: AuthUser) {
    return this.importer.commit(dto, actor);
  }
  @Get('admin/students/import/template')
  async template(@Query() query: TemplateQueryDto, @Res({ passthrough: true }) res: Response) {
    const file = await this.importer.template(query);
    res.set(downloadHeaders(file, 'Mau danh sach tai khoan'));
    return new StreamableFile(file.buffer);
  }

  /** Xuất danh sách người dùng theo đúng bộ lọc đang xem (không phân trang). */
  @Get('users/export')
  async exportUsers(@Query() query: ExportUsersQueryDto, @CurrentUser() actor: AuthUser, @Res({ passthrough: true }) res: Response) {
    const search = query.search?.trim();
    const where: Prisma.UserWhereInput = {
      ...(search ? { OR: [{ displayName: { contains: search, mode: 'insensitive' } }, { email: { contains: search, mode: 'insensitive' } }, { studentProfile: { is: { studentCode: { contains: search, mode: 'insensitive' } } } }] } : {}),
      role: query.role ? query.role as 'TECHNICIAN' | 'LECTURER' | 'STUDENT' : { not: 'OWNER' },
      ...(query.status ? { status: query.status as 'ACTIVE' | 'LOCKED' } : {}),
      ...(query.classId ? { AND: [{ OR: [{ enrollments: { some: { sectionId: query.classId, status: 'ENROLLED' } } }, { lecturedCourseSections: { some: { id: query.classId } } }] }] } : {}),
      ...lecturerFilters(query.role, query.review, query.subjectId),
    };
    const users = await this.prisma.user.findMany({ where, select: { email: true, displayName: true, role: true, status: true, createdAt: true, subjectAssignments: { select: { subject: { select: { code: true } } }, orderBy: { subject: { code: 'asc' } } }, studentProfile: { select: { studentCode: true } }, enrollments: { where: { status: 'ENROLLED' }, select: { section: { select: { code: true } } } } }, orderBy: [{ role: 'asc' }, { displayName: 'asc' }], take: 20_000 });
    const studentsOnly = query.role === 'STUDENT';
    const headers = studentsOnly ? ['STT', 'Mã SV', 'Họ và tên', 'Email', 'Lớp học phần', 'Trạng thái'] : ['STT', 'Mã SV', 'Họ và tên', 'Email', 'Vai trò', 'Trạng thái', 'Môn phụ trách'];
    const rows = users.map((u, i) => studentsOnly
      ? [i + 1, u.studentProfile?.studentCode ?? '', u.displayName, u.email, u.enrollments.map((e) => e.section.code).join(', '), u.status === 'ACTIVE' ? 'Hoạt động' : 'Đã khóa']
      : [i + 1, u.studentProfile?.studentCode ?? '', u.displayName, u.email, ROLE_LABEL[u.role] ?? u.role, u.status === 'ACTIVE' ? 'Hoạt động' : 'Đã khóa', u.role === 'LECTURER' ? u.subjectAssignments.map(item => item.subject.code).join('; ') : '']);
    const file = await renderTable(query.format, { title: studentsOnly ? 'Danh sách sinh viên' : 'Danh sách người dùng', subtitle: `${users.length} tài khoản · xuất lúc ${new Date().toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })}`, sheetName: studentsOnly ? 'Sinh viên' : 'Người dùng', headers, rows, widths: studentsOnly ? [0.5, 1.1, 2, 2.4, 1.4, 0.9] : [0.5, 1.1, 2, 2.4, 1.1, 0.9, 1.6] });
    await recordAudit(this.prisma, { data: { actorId: actor.id, action: 'Xuất danh sách người dùng', entityType: 'Người dùng', entityId: 'export', diff: { format: query.format, count: users.length, role: query.role || null } } });
    res.set(downloadHeaders(file, studentsOnly ? 'Danh sach sinh vien' : 'Danh sach nguoi dung'));
    return new StreamableFile(file.buffer);
  }

}
