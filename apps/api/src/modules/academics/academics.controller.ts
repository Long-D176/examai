import { recordAudit } from '../../shared/audit-log';
import { BadRequestException, Body, ConflictException, Controller, Delete, ForbiddenException, Get, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Put, Query, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { CurrentUser, Roles } from '../../shared/auth.decorators';
import { AuthGuard } from '../../shared/auth.guard';
import type { AuthUser } from '../../shared/auth.types';
import { CsrfGuard } from '../../shared/csrf.guard';
import { RolesGuard } from '../../shared/roles.guard';
import { retryOnTransactionConflict } from '../../shared/transaction-conflict';
import { nextUpdatedAt } from '../../shared/edit-version';
import { assertConflictsConfirmed, conflictAuditDiff, findSubjectEnrollmentConflicts } from './enrollment-conflicts';
import { AddMemberDto, CreateClassDto, CreateSubjectDto, CreateTopicDto, DeleteAcademicDto, QuestionBankMetadataQuery, SetEnrollmentDto, SetMembersDto, SetStudentProfileDto, UpdateClassDto, UpdateSemesterDto, UpdateSubjectDto, UpdateTopicDto } from './dto';

const academicTables = { subject: 'Subject', topic: 'SubjectTopic', semester: 'Semester', courseSection: 'Class' } as const;
const academicLabels = { subject: 'môn học', topic: 'chủ đề', semester: 'học kỳ', courseSection: 'lớp học phần' };
const catalogId = new ParseUUIDPipe({ exceptionFactory: () => new BadRequestException('Mã danh mục không hợp lệ') });

const subjectName = (value: string) => value.normalize('NFC').replace(/\s+/gu, ' ').trim();
const subjectNameKey = (value: string) => subjectName(value).toLocaleLowerCase('vi');

async function validateSubjectName(tx: Prisma.TransactionClient, name: string, id?: string) {
  const normalized = subjectName(name);
  if (normalized.length < 2) throw new BadRequestException('Tên môn học phải có ít nhất 2 ký tự');
  const key = subjectNameKey(normalized);
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'subject-name:' + key}))`;
  const subjects = await tx.subject.findMany({ select: { id: true, name: true } });
  if (subjects.some((subject) => subject.id !== id && subjectNameKey(subject.name) === key)
    && !subjects.some((subject) => subject.id === id && subjectNameKey(subject.name) === key)) {
    throw new ConflictException({ code: 'SUBJECT_NAME_EXISTS', message: 'Tên môn học đã được sử dụng' });
  }
  return normalized;
}

async function lockAcademicRecord(tx: Prisma.TransactionClient, kind: keyof typeof academicTables, id: string, expected?: string, subjectId?: string) {
  const subjectFilter = subjectId ? Prisma.sql`AND "subjectId" = ${subjectId}::uuid` : Prisma.empty;
  const [item] = await tx.$queryRaw<{ updatedAt: Date }[]>(Prisma.sql`
    SELECT "updatedAt" FROM ${Prisma.raw(`"${academicTables[kind]}"`)}
    WHERE "id" = ${id}::uuid ${subjectFilter} FOR UPDATE`);
  if (!item) throw new NotFoundException(`Không tìm thấy ${academicLabels[kind]}`);
  if (expected && Date.parse(expected) !== item.updatedAt.getTime()) {
    throw new ConflictException({ code: 'RECORD_CHANGED', message: 'Danh mục đã thay đổi. Hãy tải lại bản mới trước khi lưu.' });
  }
  return nextUpdatedAt(item.updatedAt);
}

@ApiTags('academics')
@Controller()
@UseGuards(AuthGuard, RolesGuard)
export class AcademicsController {
  constructor(private readonly prisma: PrismaService) {}

  @Get('admin/subjects/:id/question-bank') @Roles('TECHNICIAN')
  async questionBankMetadata(@Param('id', ParseUUIDPipe) subjectId: string, @Query() query: QuestionBankMetadataQuery) {
    const pageSize = 25;
    return this.prisma.$transaction(async (tx) => {
      if (!(await tx.subject.findUnique({ where: { id: subjectId }, select: { id: true } }))) throw new NotFoundException('Không tìm thấy môn học');
      const where = { subjectId, ...(query.status ? { status: query.status } : {}), ...(query.difficulty ? { difficulty: query.difficulty } : {}) };
      const groups = await tx.question.groupBy({ by: ['status', 'difficulty'], where: { subjectId }, _count: { _all: true } });
      const summary = { total: 0, byStatus: { DRAFT: 0, PENDING: 0, APPROVED: 0, ARCHIVED: 0 }, byDifficulty: { EASY: 0, MEDIUM: 0, HARD: 0, UNKNOWN: 0 } };
      for (const group of groups) { summary.total += group._count._all; summary.byStatus[group.status] += group._count._all; summary.byDifficulty[group.difficulty] += group._count._all; }
      const total = await tx.question.count({ where });
      const totalPages = Math.max(1, Math.ceil(total / pageSize));
      const page = Math.min(query.page, totalPages);
      // Metadata allowlist: no content, options, explanation, context or review comments.
      const items = await tx.question.findMany({ where, select: { id: true, status: true, difficulty: true, version: true, createdAt: true, updatedAt: true, owner: { select: { displayName: true } } }, orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }], skip: (page - 1) * pageSize, take: pageSize });
      return { items, summary, pagination: { page, pageSize, total, totalPages } };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
  }

  @Delete('subjects/:id') @Roles('TECHNICIAN') @UseGuards(CsrfGuard)
  deleteSubject(@Param('id', ParseUUIDPipe) id: string, @Body() dto: DeleteAcademicDto, @CurrentUser() actor: AuthUser) { return this.deleteUnused('subject', id, dto, actor); }

  @Delete('semesters/:id') @Roles('TECHNICIAN') @UseGuards(CsrfGuard)
  deleteSemester() { throw new ForbiddenException('Danh mục học kỳ cố định, không được thêm hoặc xóa học kỳ'); }

  @Delete(['course-sections/:id', 'classes/:id']) @Roles('TECHNICIAN') @UseGuards(CsrfGuard)
  deleteCourseSection(@Param('id', ParseUUIDPipe) id: string, @Body() dto: DeleteAcademicDto, @CurrentUser() actor: AuthUser) { return this.deleteUnused('courseSection', id, dto, actor); }

  private async deleteUnused(kind: 'subject' | 'semester' | 'courseSection', id: string, dto: DeleteAcademicDto, actor: AuthUser) {
    if (dto.reason.trim().length < 3) throw new BadRequestException('Cần nhập lý do ít nhất 3 ký tự');
    const tables = { subject: 'Subject', semester: 'Semester', courseSection: 'Class' } as const;
    const labels = { subject: 'Môn học', semester: 'Học kỳ', courseSection: 'Lớp học phần' };
    return this.prisma.$transaction(async (tx) => {
      // Whitelisted table names only. Parent row lock also blocks concurrent FK inserts,
      // including relations whose legacy FK otherwise allows cascading deletion.
      const [item] = await tx.$queryRaw<Array<{ id: string; code: string }>>(Prisma.sql`SELECT "id", "code" FROM ${Prisma.raw(`"${tables[kind]}"`)} WHERE "id" = ${id}::uuid FOR UPDATE`);
      if (!item) throw new NotFoundException(`Không tìm thấy ${labels[kind].toLowerCase()}`);
      if (dto.confirmation !== item.code) throw new BadRequestException('Nhập chính xác mã danh mục để xác nhận xóa');
      const links: Array<[string, number]> = [];
      if (kind === 'subject') {
        links.push(['lớp học phần', await tx.courseSection.count({ where: { subjectId: id } })], ['câu hỏi', await tx.question.count({ where: { subjectId: id } })], ['kỳ thi', await tx.exam.count({ where: { subjectId: id } })], ['phân công giảng viên', await tx.lecturerSubject.count({ where: { subjectId: id } })], ['chủ đề', await tx.subjectTopic.count({ where: { subjectId: id } })]);
      } else if (kind === 'semester') {
        links.push(['lớp học phần', await tx.courseSection.count({ where: { semesterId: id } })], ['kỳ thi', await tx.exam.count({ where: { semesterId: id } })]);
      } else {
        links.push(['đăng ký học (kể cả đã rút/hoàn thành)', await tx.enrollment.count({ where: { sectionId: id } })], ['phạm vi kỳ thi', await tx.examScope.count({ where: { sectionId: id } })]);
      }
      const used = links.filter(([, count]) => count > 0);
      if (used.length) throw new ConflictException(`Không thể xóa ${labels[kind].toLowerCase()}: còn ${used.map(([label, count]) => `${count} ${label}`).join(', ')}. Dữ liệu liên quan được giữ nguyên.`);
      if (kind === 'subject') await tx.subject.delete({ where: { id } });
      else if (kind === 'semester') await tx.semester.delete({ where: { id } });
      else await tx.courseSection.delete({ where: { id } });
      await recordAudit(tx, { data: { actorId: actor.id, action: 'Xóa danh mục chưa sử dụng', entityType: labels[kind], entityId: id, diff: { code: item.code, reason: dto.reason.trim() } } });
      return { success: true, id };
    });
  }

  @Get('my/academic-profile') @Roles('STUDENT')
  async myAcademicProfile(@CurrentUser() user: AuthUser) {
    const profile = await this.prisma.studentProfile.findUnique({ where: { userId: user.id } });
    const enrollments = await this.prisma.enrollment.findMany({ where: { studentId: user.id }, include: { section: { include: { subject: true, semester: true, lecturer: { select: { id: true, displayName: true } } } } }, orderBy: { enrolledAt: 'desc' } });
    return { profile, enrollments };
  }

  @Get('my/course-sections') @Roles('STUDENT')
  async myCourseSections(@CurrentUser() user: AuthUser) {
    const items = await this.prisma.enrollment.findMany({
      where: { studentId: user.id },
      select: { status: true, section: { select: { id: true, code: true, name: true, subject: { select: { id: true, code: true, name: true } }, semester: { select: { id: true, name: true } }, lecturer: { select: { displayName: true } } } } },
      orderBy: [{ section: { code: 'asc' } }],
    });
    return { items };
  }

  @Get('my/course-sections/:id/exams') @Roles('STUDENT')
  async myCourseSectionExams(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    const enrollment = await this.prisma.enrollment.findUnique({ where: { sectionId_studentId: { sectionId: id, studentId: user.id } }, select: { sectionId: true } });
    if (!enrollment) throw new NotFoundException('Không tìm thấy lớp học phần');
    const items = await this.prisma.exam.findMany({
      where: { scopes: { some: { sectionId: id } }, OR: [{ status: 'PUBLISHED', candidates: { some: { studentId: user.id } } }, { attempts: { some: { studentId: user.id } } }] },
      select: { id: true, title: true, type: true, status: true, opensAt: true, closesAt: true, admissionPaused: true, frozenAt: true, durationSeconds: true, mode: true, resultsPublishedAt: true, candidates: { where: { studentId: user.id }, select: { status: true } }, attempts: { where: { studentId: user.id }, select: { id: true, status: true, submittedAt: true }, orderBy: { attemptNumber: 'desc' } } },
      orderBy: [{ opensAt: 'desc' }, { id: 'asc' }],
    });
    return { items };
  }

  @Get('subjects') @Roles('TECHNICIAN', 'LECTURER')
  async subjects(@CurrentUser() user: AuthUser) {
    return { items: await this.prisma.subject.findMany({ where: user.role === 'LECTURER' ? { lecturerAssignments: { some: { lecturerId: user.id } } } : undefined, orderBy: { code: 'asc' }, include: { topics: { orderBy: { name: 'asc' } } } }) };
  }

  @Post('subjects') @Roles('TECHNICIAN') @UseGuards(CsrfGuard)
  createSubject(@Body() dto: CreateSubjectDto, @CurrentUser() actor: AuthUser) {
    return this.prisma.$transaction(async (tx) => {
      const name = await validateSubjectName(tx, dto.name);
      const subject = await tx.subject.create({ data: { code: dto.code.trim().toUpperCase(), name } });
      await recordAudit(tx, { data: { actorId: actor.id, action: 'Tạo môn học', entityType: 'Môn học', entityId: subject.id } });
      return subject;
    });
  }

  @Patch('subjects/:id') @Roles('TECHNICIAN') @UseGuards(CsrfGuard)
  async updateSubject(@Param('id', catalogId) id: string, @Body() dto: UpdateSubjectDto, @CurrentUser() actor: AuthUser) {
    return this.prisma.$transaction(async (tx) => {
      const updatedAt = await lockAcademicRecord(tx, 'subject', id, dto.expectedUpdatedAt);
      const name = await validateSubjectName(tx, dto.name, id);
      const item = await tx.subject.update({ where: { id }, data: { code: dto.code.trim().toUpperCase(), name, updatedAt } });
      await recordAudit(tx, { data: { actorId: actor.id, action: 'Cập nhật môn học', entityType: 'Môn học', entityId: id } });
      return item;
    });
  }

  @Post('subjects/:id/topics') @Roles('TECHNICIAN') @UseGuards(CsrfGuard)
  async createTopic(@Param('id') subjectId: string, @Body() dto: CreateTopicDto, @CurrentUser() actor: AuthUser) {
    if (!(await this.prisma.subject.findUnique({ where: { id: subjectId } }))) throw new NotFoundException('Không tìm thấy môn học');
    return this.prisma.$transaction(async (tx) => {
      const topic = await tx.subjectTopic.create({ data: { subjectId, name: dto.name.trim() } });
      await recordAudit(tx, { data: { actorId: actor.id, action: 'Tạo chủ đề', entityType: 'Chủ đề', entityId: topic.id } });
      return topic;
    });
  }

  @Patch('subjects/:id/topics/:topicId') @Roles('TECHNICIAN') @UseGuards(CsrfGuard)
  async updateTopic(@Param('id', catalogId) subjectId: string, @Param('topicId', catalogId) topicId: string, @Body() dto: UpdateTopicDto, @CurrentUser() actor: AuthUser) {
    return this.prisma.$transaction(async (tx) => {
      const updatedAt = await lockAcademicRecord(tx, 'topic', topicId, dto.expectedUpdatedAt, subjectId);
      const topic = await tx.subjectTopic.update({ where: { id: topicId }, data: { name: dto.name.trim(), updatedAt } });
      await recordAudit(tx, { data: { actorId: actor.id, action: 'Cập nhật chủ đề', entityType: 'Chủ đề', entityId: topicId } });
      return topic;
    });
  }

  /** Chủ đề là danh mục cấu trúc độc lập với câu hỏi/đề thi nên xóa không ảnh hưởng dữ liệu thi. */
  @Delete('subjects/:id/topics/:topicId') @Roles('TECHNICIAN') @UseGuards(CsrfGuard)
  async deleteTopic(@Param('id', ParseUUIDPipe) subjectId: string, @Param('topicId', ParseUUIDPipe) topicId: string, @CurrentUser() actor: AuthUser) {
    const topic = await this.prisma.subjectTopic.findFirst({ where: { id: topicId, subjectId } });
    if (!topic) throw new NotFoundException('Không tìm thấy chủ đề');
    return this.prisma.$transaction(async (tx) => {
      await tx.subjectTopic.delete({ where: { id: topicId } });
      await recordAudit(tx, { data: { actorId: actor.id, action: 'Xóa chủ đề', entityType: 'Chủ đề', entityId: topicId, diff: { name: topic.name } } });
      return { success: true, id: topicId };
    });
  }

  @Get('semesters') @Roles('TECHNICIAN', 'LECTURER')
  async semesters() { return { items: await this.prisma.semester.findMany({ orderBy: { startsAt: 'desc' } }) }; }

  @Post('semesters') @Roles('TECHNICIAN') @UseGuards(CsrfGuard)
  createSemester() { throw new ForbiddenException('Danh mục học kỳ cố định, không được thêm hoặc xóa học kỳ'); }

  @Patch('semesters/:id') @Roles('TECHNICIAN') @UseGuards(CsrfGuard)
  async updateSemester(@Param('id', catalogId) id: string, @Body() { expectedUpdatedAt, ...dto }: UpdateSemesterDto, @CurrentUser() actor: AuthUser) {
    const startsAt = new Date(dto.startsAt); const endsAt = new Date(dto.endsAt);
    if (startsAt >= endsAt) throw new BadRequestException('Ngày kết thúc học kỳ phải sau ngày bắt đầu');
    if (startsAt.getUTCFullYear() < 1950 || endsAt.getUTCFullYear() > 2099) throw new BadRequestException('Cần nhập lịch học kỳ chính thức thay cho ngày placeholder');
    return this.prisma.$transaction(async (tx) => {
      const updatedAt = await lockAcademicRecord(tx, 'semester', id, expectedUpdatedAt);
      const before = await tx.semester.findUniqueOrThrow({ where: { id } });
      const item = await tx.semester.update({ where: { id }, data: { ...dto, code: dto.code.trim().toUpperCase(), startsAt, endsAt, mappingVerified: true, updatedAt } });
      await recordAudit(tx, { data: { actorId: actor.id, action: 'Xác nhận và cập nhật học kỳ', entityType: 'Học kỳ', entityId: id, diff: { before: { code: before.code, mappingVerified: before.mappingVerified }, after: { ...dto } } } });
      return item;
    });
  }

  @Put('admin/students/:id/profile') @Roles('TECHNICIAN') @UseGuards(CsrfGuard)
  async setStudentProfile(@Param('id') userId: string, @Body() dto: SetStudentProfileDto, @CurrentUser() actor: AuthUser) {
    if (!(await this.prisma.user.findFirst({ where: { id: userId, role: 'STUDENT' } }))) throw new NotFoundException('Không tìm thấy sinh viên');
    return this.prisma.$transaction(async (tx) => {
      const studentCode = dto.studentCode.trim().toUpperCase();
      const profile = await tx.studentProfile.upsert({ where: { userId }, create: { userId, studentCode }, update: { studentCode } });
      await recordAudit(tx, { data: { actorId: actor.id, action: 'Cập nhật hồ sơ sinh viên', entityType: 'Sinh viên', entityId: userId } });
      return profile;
    });
  }

  @Get(['course-sections', 'classes']) @Roles('TECHNICIAN', 'LECTURER')
  async courseSections(@CurrentUser() user: AuthUser, @Query('subjectId') subjectId?: string, @Query('semesterId') semesterId?: string, @Query('includeEnrollmentHistory') includeEnrollmentHistory?: string, @Query('page') pageQuery?: string, @Query('limit') limitQuery?: string, @Query('search') search?: string, @Query('lecturerId') lecturerId?: string) {
    const statusFilter = includeEnrollmentHistory === 'true' ? undefined : { status: 'ENROLLED' as const };
    const parsePage = (value: string | undefined, fallback: number, max: number) => {
      if (value === undefined) return fallback;
      if (!/^\d+$/.test(value) || Number(value) < 1 || Number(value) > max) throw new BadRequestException('Tham số phân trang không hợp lệ');
      return Number(value);
    };
    const page = pageQuery === undefined && limitQuery === undefined ? undefined : parsePage(pageQuery, 1, 1_000_000);
    const limit = page === undefined ? undefined : parsePage(limitQuery, 25, 100);
    if (search && search.trim().length > 100) throw new BadRequestException('Từ khóa tìm kiếm tối đa 100 ký tự');
    const where: Prisma.CourseSectionWhereInput = { ...(user.role === 'LECTURER' ? { lecturerId: user.id } : lecturerId ? { lecturerId } : {}), ...(subjectId ? { subjectId } : {}), ...(semesterId ? { semesterId } : {}), ...(search?.trim() ? { OR: [{ name: { contains: search.trim(), mode: 'insensitive' } }, { code: { contains: search.trim(), mode: 'insensitive' } }] } : {}) };
    const total = page === undefined ? undefined : await this.prisma.courseSection.count({ where });
    const currentPage = page === undefined ? undefined : Math.min(page, Math.max(1, Math.ceil((total ?? 0) / limit!)));
    const items = await this.prisma.courseSection.findMany({ where, include: { subject: true, semester: true, lecturer: { select: { id: true, displayName: true } }, _count: { select: { enrollments: { where: statusFilter } } } }, orderBy: { code: 'asc' }, ...(currentPage && limit ? { skip: (currentPage - 1) * limit, take: limit } : {}) });
    return { items: items.map((item) => ({ ...item, term: item.semester.name, _count: { ...item._count, members: item._count.enrollments } })), ...(page !== undefined ? { pagination: { page: currentPage, limit, total, pageCount: Math.ceil(total! / limit!) } } : {}) };
  }

  @Post(['course-sections', 'classes']) @Roles('TECHNICIAN') @UseGuards(CsrfGuard)
  async createCourseSection(@Body() dto: CreateClassDto, @CurrentUser() actor: AuthUser) {
    if (!dto.lecturerId || !dto.semesterId || !dto.code) throw new BadRequestException('Cần chọn giảng viên, học kỳ và mã lớp học phần');
    const [lecturer, semester, assignment] = await Promise.all([
      this.prisma.user.findFirst({ where: { id: dto.lecturerId, role: 'LECTURER', status: 'ACTIVE' } }),
      this.prisma.semester.findUnique({ where: { id: dto.semesterId } }),
      this.prisma.lecturerSubject.findUnique({ where: { lecturerId_subjectId: { lecturerId: dto.lecturerId, subjectId: dto.subjectId } } }),
    ]);
    if (!lecturer) throw new NotFoundException('Không tìm thấy giảng viên hoạt động');
    if (!semester) throw new NotFoundException('Không tìm thấy học kỳ');
    if (!assignment) throw new BadRequestException('Giảng viên chưa được phân công môn học này');
    return this.prisma.$transaction(async (tx) => {
      const item = await tx.courseSection.create({ data: { subjectId: dto.subjectId, semesterId: dto.semesterId!, lecturerId: dto.lecturerId!, code: dto.code!.trim().toUpperCase(), name: dto.name.trim(), legacyTerm: semester.name } });
      await recordAudit(tx, { data: { actorId: actor.id, action: 'Tạo lớp học phần', entityType: 'Lớp học phần', entityId: item.id } });
      return item;
    });
  }

  private async visibleSection(id: string, user: AuthUser) {
    const item = await this.prisma.courseSection.findFirst({ where: { id, ...(user.role === 'LECTURER' ? { lecturerId: user.id } : {}) } });
    if (!item) throw new NotFoundException('Không tìm thấy lớp học phần');
    return item;
  }

  @Get('course-sections/:id') @Roles('TECHNICIAN', 'LECTURER')
  async courseSection(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    await this.visibleSection(id, user);
    const item = await this.prisma.courseSection.findUniqueOrThrow({ where: { id }, include: { subject: true, semester: true, lecturer: { select: { id: true, displayName: true } }, _count: { select: { enrollments: { where: { status: 'ENROLLED' } } } } } });
    return { ...item, term: item.semester.name, _count: { members: item._count.enrollments } };
  }

  @Patch('course-sections/:id') @Roles('TECHNICIAN') @UseGuards(CsrfGuard)
  async updateCourseSection(@Param('id', catalogId) id: string, @Body() dto: UpdateClassDto, @CurrentUser() actor: AuthUser) {
    return this.prisma.$transaction(async (tx) => {
      const updatedAt = await lockAcademicRecord(tx, 'courseSection', id, dto.expectedUpdatedAt);
      const section = await tx.courseSection.findUniqueOrThrow({ where: { id } });
      if (dto.lecturerId !== section.lecturerId && await tx.examScope.count({ where: { sectionId: id } })) throw new ConflictException('Lớp đã được gán vào kỳ thi; cần xử lý quyền giảng viên và kỳ thi trước khi đổi người phụ trách');
      const [lecturer, assignment] = await Promise.all([
        tx.user.findFirst({ where: { id: dto.lecturerId, role: 'LECTURER', status: 'ACTIVE' } }),
        tx.lecturerSubject.findUnique({ where: { lecturerId_subjectId: { lecturerId: dto.lecturerId, subjectId: section.subjectId } } }),
      ]);
      if (!lecturer) throw new NotFoundException('Không tìm thấy giảng viên hoạt động');
      if (!assignment) throw new BadRequestException('Giảng viên chưa được phân công môn học này');
      const item = await tx.courseSection.update({ where: { id }, data: { code: dto.code.trim().toUpperCase(), name: dto.name.trim(), lecturerId: dto.lecturerId, updatedAt } });
      await recordAudit(tx, { data: { actorId: actor.id, action: 'Cập nhật lớp học phần', entityType: 'Lớp học phần', entityId: id } });
      return item;
    });
  }

  @Get(['course-sections/:id/enrollments', 'classes/:id/members']) @Roles('TECHNICIAN', 'LECTURER')
  async enrollments(@Param('id') id: string, @CurrentUser() user: AuthUser, @Query('page') pageQuery?: string, @Query('limit') limitQuery?: string, @Query('search') search?: string, @Query('status') enrollmentStatus?: string) {
    await this.visibleSection(id, user);
    if (search && search.trim().length > 100) throw new BadRequestException('Từ khóa tìm kiếm tối đa 100 ký tự');
    if (enrollmentStatus && !['ENROLLED', 'WITHDRAWN', 'COMPLETED'].includes(enrollmentStatus)) throw new BadRequestException('Trạng thái đăng ký học không hợp lệ');
    const parsePage = (value: string | undefined, fallback: number, max: number) => {
      if (value === undefined) return fallback;
      if (!/^\d+$/.test(value) || Number(value) < 1 || Number(value) > max) throw new BadRequestException('Tham số phân trang không hợp lệ');
      return Number(value);
    };
    const page = pageQuery === undefined && limitQuery === undefined ? undefined : parsePage(pageQuery, 1, 1_000_000);
    const limit = page === undefined ? undefined : parsePage(limitQuery, 25, 100);
    const where: Prisma.EnrollmentWhereInput = { sectionId: id, ...(enrollmentStatus ? { status: enrollmentStatus as 'ENROLLED' | 'WITHDRAWN' | 'COMPLETED' } : {}), ...(search?.trim() ? { student: { OR: [{ displayName: { contains: search.trim(), mode: 'insensitive' } }, { email: { contains: search.trim(), mode: 'insensitive' } }, { studentProfile: { is: { studentCode: { contains: search.trim(), mode: 'insensitive' } } } }] } } : {}) };
    const total = page === undefined ? undefined : await this.prisma.enrollment.count({ where });
    const currentPage = page === undefined ? undefined : Math.min(page, Math.max(1, Math.ceil((total ?? 0) / limit!)));
    const items = await this.prisma.enrollment.findMany({ where, include: { student: { select: { id: true, displayName: true, email: true, status: true, studentProfile: true } } }, orderBy: { enrolledAt: 'asc' }, ...(currentPage && limit ? { skip: (currentPage - 1) * limit, take: limit } : {}) });
    return { items: items.map((item) => ({ ...item.student, enrollmentStatus: item.status, enrolledAt: item.enrolledAt, withdrawnAt: item.withdrawnAt })), ...(page !== undefined ? { pagination: { page: currentPage, limit, total, pageCount: Math.ceil(total! / limit!) } } : {}) };
  }

  @Put('course-sections/:id/enrollments') @Roles('TECHNICIAN') @UseGuards(CsrfGuard)
  async setEnrollment(@Param('id') sectionId: string, @Body() dto: SetEnrollmentDto, @CurrentUser() actor: AuthUser) {
    await this.visibleSection(sectionId, actor);
    if (!(await this.prisma.user.findFirst({ where: { id: dto.studentId, role: 'STUDENT', status: 'ACTIVE' } }))) throw new NotFoundException('Không tìm thấy tài khoản sinh viên hoạt động');
    return retryOnTransactionConflict(() => this.prisma.$transaction(async (tx) => {
    const conflicts = dto.status === 'ENROLLED' ? await findSubjectEnrollmentConflicts(tx, [{ studentId: dto.studentId, sectionId }]) : [];
    assertConflictsConfirmed(conflicts, dto.confirmConflicts);
    const item = await tx.enrollment.upsert({ where: { sectionId_studentId: { sectionId, studentId: dto.studentId } }, create: { sectionId, studentId: dto.studentId, status: dto.status, withdrawnAt: dto.status === 'WITHDRAWN' ? new Date() : null }, update: { status: dto.status, withdrawnAt: dto.status === 'WITHDRAWN' ? new Date() : null } });
    await recordAudit(tx, { data: { actorId: actor.id, action: 'Cập nhật đăng ký học', entityType: 'Đăng ký học', entityId: `${sectionId}:${dto.studentId}`, diff: { status: dto.status, ...conflictAuditDiff(conflicts) } } });
    return item;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }));
  }

  @Post('classes/:id/members') @Roles('TECHNICIAN') @UseGuards(CsrfGuard)
  async addMember(@Param('id') sectionId: string, @Body() dto: AddMemberDto, @CurrentUser() actor: AuthUser) {
    const student = await this.prisma.user.findFirst({ where: { email: dto.email.trim().toLowerCase(), role: 'STUDENT', status: 'ACTIVE' } });
    if (!student) throw new NotFoundException('Không tìm thấy tài khoản sinh viên đang hoạt động với email này');
    await this.setEnrollment(sectionId, { studentId: student.id, status: 'ENROLLED', confirmConflicts: dto.confirmConflicts }, actor);
    return student;
  }

  @Put('classes/:id/members') @Roles('TECHNICIAN') @UseGuards(CsrfGuard)
  async setMembers(@Param('id') sectionId: string, @Body() dto: SetMembersDto, @CurrentUser() actor: AuthUser) {
    const count = await this.prisma.user.count({ where: { id: { in: dto.studentIds }, role: 'STUDENT', status: 'ACTIVE' } });
    if (count !== dto.studentIds.length) throw new NotFoundException('Danh sách có sinh viên không hợp lệ');
    await retryOnTransactionConflict(() => this.prisma.$transaction(async (tx) => {
      const conflicts = await findSubjectEnrollmentConflicts(tx, dto.studentIds.map((studentId) => ({ studentId, sectionId })));
      assertConflictsConfirmed(conflicts, dto.confirmConflicts);
      await tx.enrollment.updateMany({ where: { sectionId, studentId: { notIn: dto.studentIds }, status: 'ENROLLED' }, data: { status: 'WITHDRAWN', withdrawnAt: new Date() } });
      for (const studentId of dto.studentIds) await tx.enrollment.upsert({ where: { sectionId_studentId: { sectionId, studentId } }, create: { sectionId, studentId }, update: { status: 'ENROLLED', withdrawnAt: null } });
      await recordAudit(tx, { data: { actorId: actor.id, action: 'Cập nhật đăng ký lớp học phần', entityType: 'Lớp học phần', entityId: sectionId, ...(conflicts.length ? { diff: conflictAuditDiff(conflicts) } : {}) } });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }));
    return { success: true, count };
  }
}
