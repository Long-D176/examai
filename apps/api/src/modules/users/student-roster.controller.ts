import { BadRequestException, Body, Controller, Get, NotFoundException, Post, Query, Res, StreamableFile, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiConsumes, ApiTags } from '@nestjs/swagger';
import { Prisma } from '@prisma/client';
import { hash } from 'argon2';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, MaxLength, ValidateNested } from 'class-validator';
import type { Response } from 'express';
import { randomBytes } from 'node:crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { CurrentUser, Roles } from '../../shared/auth.decorators';
import { AuthGuard } from '../../shared/auth.guard';
import type { AuthUser } from '../../shared/auth.types';
import { CsrfGuard } from '../../shared/csrf.guard';
import { DocumentReadError, readTable } from '../../shared/documents/read';
import { downloadHeaders, renderTable } from '../../shared/documents/write';
import { RolesGuard } from '../../shared/roles.guard';
import { retryOnTransactionConflict } from '../../shared/transaction-conflict';
import { assertConflictsConfirmed, conflictAuditDiff, findSubjectEnrollmentConflicts } from '../academics/enrollment-conflicts';
import { extractStudentRows, initialPassword, normalizeStudentRows, type ImportRole, type RowIssue } from './student-import';

const MAX_ROWS = 2000;

class ImportOptionsDto {
  @IsOptional() @IsUUID() sectionId?: string;
  @IsOptional() @IsString() @MaxLength(120) emailDomain?: string;
  /** Vai trò Admin chọn tay ở bước xem trước, dạng JSON `{ "<số dòng>": "STUDENT" | "LECTURER" }`; ghi đè cột Vai trò của tệp. */
  @IsOptional() @IsString() @MaxLength(100_000) roleOverrides?: string;
}

/** Đọc `roleOverrides` an toàn: chỉ nhận số dòng nguyên dương và hai vai trò được phép. */
export function parseRoleOverrides(value?: string): Map<number, ImportRole> {
  const out = new Map<number, ImportRole>();
  if (!value) return out;
  let parsed: unknown;
  try { parsed = JSON.parse(value); } catch { throw new BadRequestException('Danh sách vai trò không hợp lệ'); }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new BadRequestException('Danh sách vai trò không hợp lệ');
  for (const [key, role] of Object.entries(parsed as Record<string, unknown>)) {
    const row = Number(key);
    if (!Number.isInteger(row) || row < 1 || (role !== 'STUDENT' && role !== 'LECTURER')) throw new BadRequestException('Danh sách vai trò không hợp lệ');
    out.set(row, role);
  }
  return out;
}
class ImportRowDto {
  @IsInt() rowNumber!: number;
  @IsString() @MaxLength(60) studentCode!: string;
  @IsString() @MaxLength(200) displayName!: string;
  @IsString() @MaxLength(260) email!: string;
  @IsString() @MaxLength(60) classCode!: string;
  /** Bắt buộc: dòng chưa có vai trò không được gửi lên để nhập. */
  @IsIn(['STUDENT', 'LECTURER']) role!: ImportRole;
}
class CommitImportDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(MAX_ROWS) @ValidateNested({ each: true }) @Type(() => ImportRowDto) rows!: ImportRowDto[];
  @IsOptional() @IsUUID() sectionId?: string;
  @IsOptional() @IsBoolean() confirmConflicts?: boolean;
}
class ExportUsersQueryDto {
  @IsIn(['pdf', 'docx', 'csv', 'xlsx']) format!: 'pdf' | 'docx' | 'csv' | 'xlsx';
  @IsOptional() @IsIn(['', 'TECHNICIAN', 'LECTURER', 'STUDENT']) role?: string;
  @IsOptional() @IsIn(['', 'ACTIVE', 'LOCKED']) status?: string;
  @IsOptional() @IsString() @MaxLength(100) search?: string;
  @IsOptional() @IsString() classId?: string;
}
class TemplateQueryDto {
  @IsIn(['csv', 'xlsx']) format!: 'csv' | 'xlsx';
}

type CheckedRow = { rowNumber: number; studentCode: string; displayName: string; email: string; classCode: string; role: ImportRole | 'TECHNICIAN' | null; skip?: boolean; action: 'CREATE' | 'EXISTING' | 'SKIP' | 'ERROR'; issues: RowIssue[]; note?: string; userId?: string; alreadyEnrolled?: boolean; administrativeClassId?: string | null };

const ROLE_LABEL: Record<string, string> = { TECHNICIAN: 'Quản trị viên', LECTURER: 'Giảng viên', STUDENT: 'Sinh viên' };

/**
 * Nhập danh sách sinh viên và giảng viên (sinh viên có hồ sơ + tùy chọn xếp vào một lớp học phần; giảng viên chỉ tạo tài khoản,
 * phân công môn làm sau) và xuất danh sách người dùng. Dòng Quản trị viên luôn bị bỏ qua: không tạo/sửa tài khoản quản trị qua tệp.
 * Nhập hai bước: xem trước (đọc tệp, kiểm lỗi từng dòng, không ghi gì) rồi xác nhận (kiểm lại toàn bộ trên DB, chỉ ghi dòng hợp lệ).
 */
@ApiTags('users')
@Controller()
@UseGuards(AuthGuard, RolesGuard)
@Roles('TECHNICIAN')
export class StudentRosterController {
  constructor(private readonly prisma: PrismaService) {}

  @Post('admin/students/import/preview') @UseGuards(CsrfGuard) @ApiConsumes('multipart/form-data')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: Number(process.env.MAX_UPLOAD_BYTES ?? 10_485_760) } }))
  async preview(@UploadedFile() file: Express.Multer.File, @Body() options: ImportOptionsDto) {
    if (!file) throw new BadRequestException('Thiếu tệp danh sách');
    let table: string[][];
    try { table = await readTable(file.originalname, file.buffer); } catch (error) {
      if (error instanceof DocumentReadError) throw new BadRequestException(error.message);
      throw error;
    }
    const extracted = extractStudentRows(table);
    if (!extracted.rows.length) throw new BadRequestException(extracted.headerFound ? 'Tệp có tiêu đề nhưng không có dòng dữ liệu' : 'Không nhận ra cột nào. Dòng tiêu đề cần có ít nhất hai cột như "Mã SV", "Họ và tên", "Email"');
    if (extracted.rows.length > MAX_ROWS) throw new BadRequestException(`Tệp vượt quá ${MAX_ROWS} dòng; hãy chia nhỏ`);
    const section = options.sectionId ? await this.section(options.sectionId) : null;
    const overrides = parseRoleOverrides(options.roleOverrides);
    // Ô Vai trò trống mà email đã là tài khoản sinh viên/giảng viên: lấy luôn vai trò hiện có (nhập lại tệp xuất danh sách).
    const blankEmails = extracted.rows.filter((row) => !row.role?.trim() && row.email.trim()).map((row) => row.email.trim().toLowerCase());
    const knownRoles = new Map((blankEmails.length ? await this.prisma.user.findMany({ where: { email: { in: blankEmails }, role: { in: ['STUDENT', 'LECTURER'] } }, select: { email: true, role: true } }) : []).map((u) => [u.email, u.role]));
    const withRoles = extracted.rows.map((row) => {
      const chosen = overrides.get(row.rowNumber);
      if (chosen) return { ...row, role: chosen };
      if (!row.role?.trim()) { const known = knownRoles.get(row.email.trim().toLowerCase()); if (known) return { ...row, role: known }; }
      return row;
    });
    const normalized = normalizeStudentRows(withRoles, { emailDomain: options.emailDomain });
    const checked = await this.check(normalized, section?.id);
    const conflicts = section ? await this.prisma.$transaction((tx) => findSubjectEnrollmentConflicts(tx, checked.filter((r) => r.action === 'EXISTING' && r.userId && !r.alreadyEnrolled).map((r) => ({ studentId: r.userId!, sectionId: section.id })))) : [];
    return {
      fileName: file.originalname,
      headerFound: extracted.headerFound,
      columns: extracted.columns,
      section: section ? { id: section.id, code: section.code, name: section.name } : null,
      summary: { total: checked.length, create: checked.filter((r) => r.action === 'CREATE').length, existing: checked.filter((r) => r.action === 'EXISTING').length, skipped: checked.filter((r) => r.action === 'SKIP').length, errors: checked.filter((r) => r.action === 'ERROR').length, missingRole: checked.filter((r) => r.role === null).length, lecturers: checked.filter((r) => r.role === 'LECTURER' && (r.action === 'CREATE' || r.action === 'EXISTING')).length, students: checked.filter((r) => r.role === 'STUDENT' && (r.action === 'CREATE' || r.action === 'EXISTING')).length },
      conflicts,
      rows: checked.map(({ administrativeClassId: _ignored, skip: _skip, ...row }) => row),
    };
  }

  @Post('admin/students/import/commit') @UseGuards(CsrfGuard)
  async commit(@Body() dto: CommitImportDto, @CurrentUser() actor: AuthUser) {
    const section = dto.sectionId ? await this.section(dto.sectionId) : null;
    const checked = await this.check(normalizeStudentRows(dto.rows), section?.id);
    const valid = checked.filter((row) => row.action === 'CREATE' || row.action === 'EXISTING');
    if (!valid.length) throw new BadRequestException('Không có dòng hợp lệ để nhập');
    const toCreate = valid.filter((row) => row.action === 'CREATE');
    // Băm mật khẩu ngoài giao dịch (argon2 chậm có chủ đích); mật khẩu chỉ trả về một lần trong response này, không ghi log.
    const credentials = toCreate.map((row) => ({ row, password: initialPassword(randomBytes) }));
    const hashes = await Promise.all(credentials.map((item) => hash(item.password)));
    const result = await retryOnTransactionConflict(() => this.prisma.$transaction(async (tx) => {
      const createdIds: string[] = [];
      const createdStudentIds: string[] = [];
      for (const [index, { row }] of credentials.entries()) {
        const user = row.role === 'LECTURER'
          ? await tx.user.create({ data: { email: row.email, displayName: row.displayName, passwordHash: hashes[index], mustChangePassword: true, role: 'LECTURER' }, select: { id: true } })
          : await tx.user.create({ data: { email: row.email, displayName: row.displayName, passwordHash: hashes[index], mustChangePassword: true, role: 'STUDENT', studentProfile: { create: { studentCode: row.studentCode, administrativeClassId: row.administrativeClassId ?? null } } }, select: { id: true } });
        createdIds.push(user.id);
        if (row.role === 'STUDENT') createdStudentIds.push(user.id);
      }
      let enrolled = 0;
      let conflicts: Awaited<ReturnType<typeof findSubjectEnrollmentConflicts>> = [];
      if (section) {
        // Chỉ sinh viên được xếp vào lớp học phần; giảng viên phụ trách lớp gán ở trang Lớp học phần.
        const studentIds = [...createdStudentIds, ...valid.filter((row) => row.role === 'STUDENT' && row.action === 'EXISTING' && !row.alreadyEnrolled).map((row) => row.userId!)];
        conflicts = await findSubjectEnrollmentConflicts(tx, studentIds.map((studentId) => ({ studentId, sectionId: section.id })));
        assertConflictsConfirmed(conflicts, dto.confirmConflicts);
        for (const studentId of studentIds) {
          await tx.enrollment.upsert({ where: { sectionId_studentId: { sectionId: section.id, studentId } }, create: { sectionId: section.id, studentId, status: 'ENROLLED' }, update: { status: 'ENROLLED', withdrawnAt: null } });
          enrolled++;
        }
      }
      await tx.auditLog.create({ data: { actorId: actor.id, action: 'Nhập danh sách tài khoản', entityType: 'Người dùng', entityId: section?.id ?? 'import', diff: { created: createdIds.length, createdLecturers: createdIds.length - createdStudentIds.length, existing: valid.length - createdIds.length, enrolled, skipped: checked.length - valid.length, sectionId: section?.id ?? null, ...conflictAuditDiff(conflicts) } as Prisma.InputJsonValue } });
      return { created: createdIds.length, enrolled };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 120_000 }));
    return {
      ...result,
      existing: valid.length - toCreate.length,
      skipped: checked.filter((row) => row.action === 'ERROR' || row.action === 'SKIP').map((row) => ({ rowNumber: row.rowNumber, studentCode: row.studentCode, email: row.email, issues: row.issues })),
      credentials: credentials.map(({ row, password }) => ({ role: row.role, studentCode: row.studentCode, displayName: row.displayName, email: row.email, password })),
    };
  }

  @Get('admin/students/import/template')
  async template(@Query() query: TemplateQueryDto, @Res({ passthrough: true }) res: Response) {
    const file = await renderTable(query.format, { title: 'Mẫu danh sách tài khoản', subtitle: 'Vai trò: Sinh viên hoặc Giảng viên (trống = theo lựa chọn khi nhập). Sinh viên bắt buộc Mã SV; Lớp HC là mã lớp hành chính đã có. Dòng Quản trị viên bị bỏ qua.', sheetName: 'Tài khoản', headers: ['STT', 'Mã SV', 'Họ và tên', 'Email', 'Vai trò', 'Lớp HC'], rows: [[1, 'SV2026001', 'Nguyễn Văn An', 'sv2026001@truong.edu.vn', 'Sinh viên', ''], [2, 'SV2026002', 'Trần Thị Bình', 'sv2026002@truong.edu.vn', 'Sinh viên', ''], [3, '', 'Lê Minh Châu', 'chau.le@truong.edu.vn', 'Giảng viên', '']] });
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
      ...(query.classId ? { OR: [{ enrollments: { some: { sectionId: query.classId, status: 'ENROLLED' } } }, { lecturedCourseSections: { some: { id: query.classId } } }] } : {}),
    };
    const users = await this.prisma.user.findMany({ where, select: { email: true, displayName: true, role: true, status: true, createdAt: true, studentProfile: { include: { administrativeClass: true } }, enrollments: { where: { status: 'ENROLLED' }, select: { section: { select: { code: true } } } } }, orderBy: [{ role: 'asc' }, { displayName: 'asc' }], take: 20_000 });
    const studentsOnly = query.role === 'STUDENT';
    const headers = studentsOnly ? ['STT', 'Mã SV', 'Họ và tên', 'Email', 'Lớp HC', 'Lớp học phần', 'Trạng thái'] : ['STT', 'Mã SV', 'Họ và tên', 'Email', 'Vai trò', 'Lớp HC', 'Trạng thái'];
    const rows = users.map((u, i) => studentsOnly
      ? [i + 1, u.studentProfile?.studentCode ?? '', u.displayName, u.email, u.studentProfile?.administrativeClass?.code ?? '', u.enrollments.map((e) => e.section.code).join(', '), u.status === 'ACTIVE' ? 'Hoạt động' : 'Đã khóa']
      : [i + 1, u.studentProfile?.studentCode ?? '', u.displayName, u.email, ROLE_LABEL[u.role] ?? u.role, u.studentProfile?.administrativeClass?.code ?? '', u.status === 'ACTIVE' ? 'Hoạt động' : 'Đã khóa']);
    const file = await renderTable(query.format, { title: studentsOnly ? 'Danh sách sinh viên' : 'Danh sách người dùng', subtitle: `${users.length} tài khoản · xuất lúc ${new Date().toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })}`, sheetName: studentsOnly ? 'Sinh viên' : 'Người dùng', headers, rows, widths: [0.5, 1.1, 2, 2.4, 1.1, 1.4, 0.9] });
    await this.prisma.auditLog.create({ data: { actorId: actor.id, action: 'Xuất danh sách người dùng', entityType: 'Người dùng', entityId: 'export', diff: { format: query.format, count: users.length, role: query.role || null } } });
    res.set(downloadHeaders(file, studentsOnly ? 'Danh sach sinh vien' : 'Danh sach nguoi dung'));
    return new StreamableFile(file.buffer);
  }

  private async section(id: string) {
    const section = await this.prisma.courseSection.findUnique({ where: { id }, select: { id: true, code: true, name: true } });
    if (!section) throw new NotFoundException('Không tìm thấy lớp học phần');
    return section;
  }

  /** Đối chiếu DB: email/mã đã có, vai trò, lớp hành chính, đã học lớp học phần chưa. */
  private async check(rows: ReturnType<typeof normalizeStudentRows>, sectionId?: string): Promise<CheckedRow[]> {
    const emails = rows.map((r) => r.email).filter(Boolean);
    const codes = rows.map((r) => r.studentCode).filter(Boolean);
    const hasClassCode = rows.some((r) => r.classCode);
    const [byEmail, byCode, classes] = await Promise.all([
      this.prisma.user.findMany({ where: { email: { in: emails } }, select: { id: true, email: true, role: true, status: true, studentProfile: { select: { studentCode: true } }, enrollments: sectionId ? { where: { sectionId, status: 'ENROLLED' }, select: { sectionId: true } } : false } }),
      this.prisma.studentProfile.findMany({ where: { studentCode: { in: codes } }, select: { studentCode: true, user: { select: { email: true } } } }),
      // Mã lớp có thể chứa dấu cách ("KTPM K27"); so khớp sau khi bỏ khoảng trắng và viết hoa ở cả hai phía.
      hasClassCode ? this.prisma.administrativeClass.findMany({ select: { id: true, code: true } }) : Promise.resolve([] as { id: string; code: string }[]),
    ]);
    const userByEmail = new Map(byEmail.map((u) => [u.email, u]));
    const emailByCode = new Map(byCode.map((p) => [p.studentCode!, p.user.email]));
    const classByCode = new Map(classes.map((c) => [c.code.replace(/\s+/g, '').toUpperCase(), c.id]));
    return rows.map((row) => {
      const existing = row.email ? userByEmail.get(row.email) : undefined;
      // Tài khoản quản trị không bao giờ nhập/sửa qua tệp: dòng vai trò Quản trị viên hoặc email của một Admin đều bỏ qua.
      if (row.skip || existing?.role === 'TECHNICIAN' || existing?.role === 'OWNER') return { ...row, issues: [], administrativeClassId: null, action: 'SKIP' as const, note: 'Tài khoản quản trị — không nhập qua tệp' };
      const issues = [...row.issues];
      const isStudent = row.role === 'STUDENT';
      const codeOwner = row.studentCode ? emailByCode.get(row.studentCode) : undefined;
      const administrativeClassId = row.classCode ? classByCode.get(row.classCode) ?? null : null;
      if (row.classCode && !administrativeClassId) issues.push({ field: 'classCode', message: `Không có lớp hành chính ${row.classCode}` });
      if (existing && existing.role !== row.role) issues.push({ field: 'email', message: `Email đã là tài khoản ${(ROLE_LABEL[existing.role] ?? existing.role).toLocaleLowerCase('vi')}` });
      else if (existing && existing.status !== 'ACTIVE') issues.push({ field: 'email', message: 'Tài khoản đang bị khóa' });
      if (isStudent && existing?.role === 'STUDENT') {
        if (existing.studentProfile?.studentCode && existing.studentProfile.studentCode !== row.studentCode) issues.push({ field: 'studentCode', message: `Email đã gắn với mã ${existing.studentProfile.studentCode}` });
        if (!existing.studentProfile?.studentCode && row.studentCode) issues.push({ field: 'studentCode', message: 'Tài khoản đã có nhưng chưa có mã sinh viên; hãy cập nhật hồ sơ trước' });
      }
      if (codeOwner && codeOwner !== row.email) issues.push({ field: 'studentCode', message: `Mã sinh viên đã thuộc ${codeOwner}` });
      const alreadyEnrolled = Boolean(isStudent && existing && Array.isArray(existing.enrollments) && existing.enrollments.length);
      return { ...row, issues, administrativeClassId, action: issues.length ? 'ERROR' as const : existing ? 'EXISTING' as const : 'CREATE' as const, userId: existing?.id, alreadyEnrolled };
    });
  }
}
