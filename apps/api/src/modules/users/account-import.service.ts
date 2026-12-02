import { recordAudit } from '../../shared/audit-log';
import { assertSubjectsExist, addLecturerSubjects } from './lecturer-subjects';
import { subjectMatcher, type MatchedSubject, type SubjectIssue, type SubjectOption } from './subject-matching';
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { hash } from 'argon2';
import { randomBytes } from 'node:crypto';
import { PrismaService } from '../../prisma/prisma.service';
import type { AuthUser } from '../../shared/auth.types';
import { DocumentReadError, readTable } from '../../shared/documents/read';
import { renderTable } from '../../shared/documents/write';
import { retryOnTransactionConflict } from '../../shared/transaction-conflict';
import { assertConflictsConfirmed, conflictAuditDiff, findSubjectEnrollmentConflicts } from '../academics/enrollment-conflicts';
import { extractStudentRows, initialPassword, normalizeStudentRows, parseRole, type ImportRole, type RowIssue } from './student-import';
import { CommitImportDto, ImportOptionsDto, TemplateQueryDto, parseRoleOverrides, parseSubjectOverrides, parseBulkSubjectIds } from './account-import.dto';
const MAX_ROWS = 2000;
type CheckedRow = { rowNumber: number; studentCode: string; displayName: string; email: string; role: ImportRole | 'TECHNICIAN' | null; skip?: boolean; action: 'CREATE' | 'EXISTING' | 'SKIP' | 'ERROR'; issues: RowIssue[]; note?: string; userId?: string; alreadyEnrolled?: boolean; subjectTokens: string[]; subjects: MatchedSubject[]; currentSubjects: SubjectOption[]; subjectIssues: SubjectIssue[] };

const ROLE_LABEL: Record<string, string> = { TECHNICIAN: 'Quản trị viên', LECTURER: 'Giảng viên', STUDENT: 'Sinh viên' };

@Injectable()
export class AccountImportService {
  constructor(private readonly prisma: PrismaService) {}
  async preview(file: Express.Multer.File, options: ImportOptionsDto) {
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
      // Dòng đặc quyền trong tệp luôn bỏ qua, kể cả khi client gửi roleOverrides.
      if (parseRole(row.role ?? '') === 'TECHNICIAN') return row;
      const chosen = overrides.get(row.rowNumber);
      if (chosen) return { ...row, role: chosen };
      if (!row.role?.trim()) { const known = knownRoles.get(row.email.trim().toLowerCase()); if (known) return { ...row, role: known }; }
      return row;
    });
    const normalized = normalizeStudentRows(withRoles, { emailDomain: options.emailDomain });
    const checked = await this.check(normalized, section?.id);
    const catalog = await this.prisma.subject.findMany({ select: { id: true, code: true, name: true } });
    const match = subjectMatcher(catalog);
    const byId = new Map(catalog.map(subject => [subject.id, subject]));
    const subjectOverrides = parseSubjectOverrides(options.subjectOverrides);
    const bulkIds = parseBulkSubjectIds(options.bulkSubjectIds);
    await assertSubjectsExist(this.prisma, [...bulkIds, ...[...subjectOverrides.values()].flat()]);
    for (const row of checked) {
      if (row.role !== 'LECTURER' || !['CREATE', 'EXISTING'].includes(row.action)) continue;
      const resolved = new Map<string, MatchedSubject>();
      if (subjectOverrides.has(row.rowNumber)) {
        for (const id of subjectOverrides.get(row.rowNumber)!) resolved.set(id, { ...byId.get(id)!, source: 'manual' });
      } else {
        for (const token of row.subjectTokens) {
          const result = match(token);
          row.subjectIssues.push(...result.issues);
          for (const subject of result.subjects) resolved.set(subject.id, { ...subject, source: 'file' });
        }
        for (const id of bulkIds) if (!resolved.has(id)) resolved.set(id, { ...byId.get(id)!, source: 'bulk' });
      }
      const current = new Set(row.currentSubjects.map(subject => subject.id));
      row.subjects = [...resolved.values()].filter(subject => !current.has(subject.id));
    }
    const lecturers = checked.filter(row => row.role === 'LECTURER' && ['CREATE', 'EXISTING'].includes(row.action));
    const conflicts = section ? await this.prisma.$transaction((tx) => findSubjectEnrollmentConflicts(tx, checked.filter((r) => r.action === 'EXISTING' && r.userId && !r.alreadyEnrolled).map((r) => ({ studentId: r.userId!, sectionId: section.id })))) : [];
    return {
      fileName: file.originalname,
      headerFound: extracted.headerFound,
      hasSubjectColumn: extracted.columns.includes('subjects'),
      columns: extracted.columns,
      section: section ? { id: section.id, code: section.code, name: section.name } : null,
      summary: { subjectAssignments: lecturers.reduce((count, row) => count + row.subjects.length, 0), lecturersWithoutSubjects: lecturers.filter(row => !row.subjects.length && !row.currentSubjects.length).length, unknownSubjects: [...new Set(lecturers.flatMap(row => row.subjectIssues.filter(issue => issue.kind === 'unknown').map(issue => issue.token)))], ambiguousSubjects: lecturers.reduce((count, row) => count + row.subjectIssues.filter(issue => issue.kind === 'ambiguous').length, 0), total: checked.length, create: checked.filter((r) => r.action === 'CREATE').length, existing: checked.filter((r) => r.action === 'EXISTING').length, skipped: checked.filter((r) => r.action === 'SKIP').length, errors: checked.filter((r) => r.action === 'ERROR').length, missingRole: checked.filter((r) => r.role === null).length, lecturers: checked.filter((r) => r.role === 'LECTURER' && (r.action === 'CREATE' || r.action === 'EXISTING')).length, students: checked.filter((r) => r.role === 'STUDENT' && (r.action === 'CREATE' || r.action === 'EXISTING')).length },
      conflicts,
      rows: checked.map(({ skip: _skip, ...row }) => row),
    };
  }

  async commit(dto: CommitImportDto, actor: AuthUser) {
    for (const row of dto.rows) if (row.subjectIds !== undefined && row.role !== 'LECTURER') throw new BadRequestException('Môn phụ trách chỉ dành cho giảng viên');
    if (new Set(dto.rows.map(row => row.rowNumber)).size !== dto.rows.length) throw new BadRequestException('Số dòng bị trùng');
    const idsByRow = new Map(dto.rows.map(row => [row.rowNumber, row.subjectIds ?? []]));
    const subjectIds = await assertSubjectsExist(this.prisma, dto.rows.flatMap(row => row.subjectIds ?? []));
    const subjects = subjectIds.length ? await this.prisma.subject.findMany({ where: { id: { in: subjectIds } }, select: { id: true, code: true } }) : [];
    const codesById = new Map(subjects.map(subject => [subject.id, subject.code]));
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
      const newIdsByRow = new Map<number, string>();
      for (const [index, { row }] of credentials.entries()) {
        const user = row.role === 'LECTURER'
          ? await tx.user.create({ data: { email: row.email, displayName: row.displayName, passwordHash: hashes[index], mustChangePassword: true, role: 'LECTURER' }, select: { id: true } })
          : await tx.user.create({ data: { email: row.email, displayName: row.displayName, passwordHash: hashes[index], mustChangePassword: true, role: 'STUDENT', studentProfile: { create: { studentCode: row.studentCode } } }, select: { id: true } });
        createdIds.push(user.id);
        newIdsByRow.set(row.rowNumber, user.id);
        if (row.role === 'STUDENT') createdStudentIds.push(user.id);
      }
      let assignedSubjects = 0;
      let lecturersWithSubjects = 0;
      for (const row of valid) if (row.role === 'LECTURER') {
        const count = await addLecturerSubjects(tx, newIdsByRow.get(row.rowNumber) ?? row.userId!, idsByRow.get(row.rowNumber) ?? []);
        assignedSubjects += count;
        if (count) lecturersWithSubjects++;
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
      await recordAudit(tx, { data: { actorId: actor.id, action: 'Nhập danh sách tài khoản', entityType: 'Người dùng', entityId: section?.id ?? 'import', diff: { subjectAssignments: assignedSubjects, lecturersWithSubjects, created: createdIds.length, createdLecturers: createdIds.length - createdStudentIds.length, existing: valid.length - createdIds.length, enrolled, skipped: checked.length - valid.length, sectionId: section?.id ?? null, ...conflictAuditDiff(conflicts) } as Prisma.InputJsonValue } });
      return { created: createdIds.length, enrolled, assignedSubjects, lecturersWithSubjects };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 120_000 }));
    return {
      ...result,
      existing: valid.length - toCreate.length,
      skipped: checked.filter((row) => row.action === 'ERROR' || row.action === 'SKIP').map((row) => ({ rowNumber: row.rowNumber, studentCode: row.studentCode, email: row.email, issues: row.issues })),
      credentials: credentials.map(({ row, password }) => ({ role: row.role, studentCode: row.studentCode, displayName: row.displayName, email: row.email, password, subjects: (idsByRow.get(row.rowNumber) ?? []).map(id => codesById.get(id)!) })),
    };
  }

  async template(query: TemplateQueryDto) {
    const file = await renderTable(query.format, { title: 'Mẫu danh sách tài khoản', subtitle: 'Vai trò: Sinh viên hoặc Giảng viên (trống = theo lựa chọn khi nhập). Sinh viên bắt buộc Mã SV. Dòng Quản trị viên bị bỏ qua. Môn phụ trách: mã hoặc tên môn, cách nhau bằng dấu ;, chỉ dùng cho giảng viên.', sheetName: 'Tài khoản', headers: ['STT', 'Mã SV', 'Họ và tên', 'Email', 'Vai trò', 'Môn phụ trách'], rows: [[1, 'SV2026001', 'Nguyễn Văn An', 'sv2026001@truong.edu.vn', 'Sinh viên', ''], [2, 'SV2026002', 'Trần Thị Bình', 'sv2026002@truong.edu.vn', 'Sinh viên', ''], [3, '', 'Lê Minh Châu', 'chau.le@truong.edu.vn', 'Giảng viên', 'INT1001; Cơ sở dữ liệu']] });
    return file;
  }
  private async section(id: string) {
    const section = await this.prisma.courseSection.findUnique({ where: { id }, select: { id: true, code: true, name: true } });
    if (!section) throw new NotFoundException('Không tìm thấy lớp học phần');
    return section;
  }

  /** Đối chiếu DB: email/mã đã có, vai trò, đã học lớp học phần chưa. */
  private async check(rows: ReturnType<typeof normalizeStudentRows>, sectionId?: string): Promise<CheckedRow[]> {
    const emails = rows.map((r) => r.email).filter(Boolean);
    const codes = rows.map((r) => r.studentCode).filter(Boolean);
    const [byEmail, byCode] = await Promise.all([
      this.prisma.user.findMany({ where: { email: { in: emails } }, select: { id: true, email: true, role: true, status: true, subjectAssignments: { select: { subject: { select: { id: true, code: true, name: true } } } }, studentProfile: { select: { studentCode: true } }, enrollments: sectionId ? { where: { sectionId, status: 'ENROLLED' }, select: { sectionId: true } } : false } }),
      this.prisma.studentProfile.findMany({ where: { studentCode: { in: codes } }, select: { studentCode: true, user: { select: { email: true } } } }),
    ]);
    const userByEmail = new Map(byEmail.map((u) => [u.email, u]));
    const emailByCode = new Map(byCode.map((p) => [p.studentCode!, p.user.email]));
    return rows.map((row) => {
      const existing = row.email ? userByEmail.get(row.email) : undefined;
      // Tài khoản quản trị không bao giờ nhập/sửa qua tệp: dòng vai trò Quản trị viên hoặc email của một Admin đều bỏ qua.
      if (row.skip || existing?.role === 'TECHNICIAN' || existing?.role === 'OWNER') return { ...row, subjects: [], currentSubjects: [], subjectIssues: [], issues: [], action: 'SKIP' as const, note: 'Tài khoản quản trị — không nhập qua tệp' };
      const issues = [...row.issues];
      const isStudent = row.role === 'STUDENT';
      const codeOwner = row.studentCode ? emailByCode.get(row.studentCode) : undefined;
      if (existing && existing.role !== row.role) issues.push({ field: 'email', message: `Email đã là tài khoản ${(ROLE_LABEL[existing.role] ?? existing.role).toLocaleLowerCase('vi')}` });
      else if (existing && existing.status !== 'ACTIVE') issues.push({ field: 'email', message: 'Tài khoản đang bị khóa' });
      if (isStudent && existing?.role === 'STUDENT') {
        if (existing.studentProfile?.studentCode && existing.studentProfile.studentCode !== row.studentCode) issues.push({ field: 'studentCode', message: `Email đã gắn với mã ${existing.studentProfile.studentCode}` });
        if (!existing.studentProfile?.studentCode && row.studentCode) issues.push({ field: 'studentCode', message: 'Tài khoản đã có nhưng chưa có mã sinh viên; hãy cập nhật hồ sơ trước' });
      }
      if (codeOwner && codeOwner !== row.email) issues.push({ field: 'studentCode', message: `Mã sinh viên đã thuộc ${codeOwner}` });
      const alreadyEnrolled = Boolean(isStudent && existing && Array.isArray(existing.enrollments) && existing.enrollments.length);
      return { ...row, subjects: [], currentSubjects: row.role === 'LECTURER' ? (existing?.subjectAssignments ?? []).map(item => item.subject) : [], subjectIssues: [], issues, action: issues.length ? 'ERROR' as const : existing ? 'EXISTING' as const : 'CREATE' as const, userId: existing?.id, alreadyEnrolled };
    });
  }
}
