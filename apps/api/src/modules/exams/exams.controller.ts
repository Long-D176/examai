import { recordAudit } from '../../shared/audit-log';
import { BadRequestException, Body, ConflictException, Controller, Delete, ForbiddenException, Get, NotFoundException, Param, Patch, Post, Put, Query, Res, StreamableFile, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { ApiTags } from '@nestjs/swagger';
import { Prisma } from '@prisma/client';
import { randomBytes } from 'node:crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { CurrentUser, Roles } from '../../shared/auth.decorators';
import { AuthGuard } from '../../shared/auth.guard';
import type { AuthUser } from '../../shared/auth.types';
import { CsrfGuard } from '../../shared/csrf.guard';
import { RolesGuard } from '../../shared/roles.guard';
import { QuestionsService } from '../questions/questions.service';
import { CreateExamDto, DeleteExamDto, ExamLifecycleDto, ExportExamQueryDto, ExportTableQueryDto, GenerateExamDto, PublishExamDto, ReconcileCandidatesDto, ReplaceQuestionDto, SetAssignmentsDto, SetAuthorDto, SetQuestionsDto, SetQuestionsPerAttemptDto, SetRulesDto, UpdateExamDto } from './dto';
import { downloadHeaders, renderExam, renderTable } from '../../shared/documents/write';
import { validateExamCalendar } from './exam-schedule';
import { notifyAuthorChanged } from '../notifications/notices';
import { assertQuestionsPerAttempt, examChanged, ExamsService } from './exams.service';
import { planAutoFill, selectRandomQuestions } from './question-selection';
import { nextUpdatedAt } from '../../shared/edit-version';
import { checkScheduleConflicts } from './schedule-conflicts';

function assertQuestionAvailability(shortages: { difficulty: string; requested: number; available: number; pinned: number }[]) {
  if (!shortages.length) return;
  const labels: Record<string, string> = { EASY: 'Dễ', MEDIUM: 'Trung bình', HARD: 'Khó' };
  throw new BadRequestException({
    code: 'INSUFFICIENT_QUESTIONS',
    message: `Không đủ câu hỏi đã duyệt. ${shortages.map(({ difficulty, requested, available }) => `Mức ${labels[difficulty]} thiếu ${requested - available} câu (cần ${requested}, hiện có ${available})`).join('. ')}`,
    details: { shortages },
  });
}

@ApiTags('exams')
@Controller('exams')
@UseGuards(AuthGuard, RolesGuard)
@Roles('TECHNICIAN', 'LECTURER')
export class ExamsController {
  constructor(private readonly prisma: PrismaService, private readonly exams: ExamsService, private readonly questionsService: QuestionsService) {}

  @Get()
  async list(@CurrentUser() user: AuthUser) {
    return { items: await this.prisma.exam.findMany({ where: ExamsService.accessWhere(user.id), include: { subject: true, semester: true, creator: { select: { id: true, displayName: true } }, author: { select: { id: true, displayName: true, email: true } }, scopes: { include: { section: { include: { semester: true } } } }, _count: { select: { selections: true, scopes: true, candidates: true, attempts: true } } }, orderBy: { createdAt: 'desc' } }) };
  }

  @Get(':id')
  get(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.exams.owned(id, user.id, { rules: true, selections: { include: { question: { include: { options: { orderBy: { position: 'asc' } } } } }, orderBy: { baseOrder: 'asc' } }, questions: { include: { options: true }, orderBy: { baseOrder: 'asc' } }, scopes: { include: { section: { include: { semester: true, subject: true } } } }, semester: true, creator: { select: { id: true, displayName: true } }, author: { select: { id: true, displayName: true, email: true } }, _count: { select: { candidates: true } } });
  }

  /** Giảng viên có thể nhận giao ra đề kỳ thi tập trung: đang hoạt động và dạy lớp học phần của đúng môn, học kỳ. */
  @Get(':id/author-options') @Roles('TECHNICIAN')
  async authorOptions(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    const exam = await this.exams.owned(id, user.id);
    ExamsService.assertOrganizer(exam, user);
    if (exam.type !== 'CENTRALIZED' || !exam.semesterId) throw new BadRequestException('Chỉ kỳ thi tập trung mới giao giảng viên ra đề');
    const sections = await this.prisma.courseSection.findMany({ where: { subjectId: exam.subjectId, semesterId: exam.semesterId, lecturer: { role: 'LECTURER', status: 'ACTIVE' } }, select: { code: true, lecturer: { select: { id: true, displayName: true, email: true } } }, orderBy: { code: 'asc' } });
    const byLecturer = new Map<string, { id: string; displayName: string; email: string; sections: string[] }>();
    for (const section of sections) {
      const item = byLecturer.get(section.lecturer.id) ?? { ...section.lecturer, sections: [] };
      item.sections.push(section.code);
      byLecturer.set(section.lecturer.id, item);
    }
    return { items: [...byLecturer.values()].sort((a, b) => a.displayName.localeCompare(b.displayName, 'vi')) };
  }

  /** Admin giao (hoặc gỡ) giảng viên ra đề cho kỳ thi tập trung còn nháp. Đề đã soạn được giữ để người mới tiếp tục. */
  @Put(':id/author') @Roles('TECHNICIAN') @UseGuards(CsrfGuard)
  async setAuthor(@Param('id') id: string, @Body() dto: SetAuthorDto, @CurrentUser() user: AuthUser) {
    const exam = await this.exams.assertDraft(id, user.id, dto.expectedUpdatedAt);
    ExamsService.assertOrganizer(exam, user);
    this.assertDraftVersion(exam, dto.expectedUpdatedAt);
    if (exam.type !== 'CENTRALIZED' || !exam.semesterId) throw new BadRequestException('Chỉ kỳ thi tập trung mới giao giảng viên ra đề');
    const authorId = dto.authorId ?? null;
    return this.mutateDraft(id, user.id, dto.expectedUpdatedAt, async (tx, updatedAt) => {
      const latest = await tx.exam.findUniqueOrThrow({ where: { id } });
      const previous = latest.authorId;
      if (authorId) {
        await ExamsService.assertAuthorTeaches(tx, authorId, latest.subjectId, latest.semesterId!);
        await checkScheduleConflicts(tx, latest, user.id, dto.confirmScheduleConflicts, [], [authorId]);
      }
      const updated = await tx.exam.update({ where: { id }, data: { authorId, updatedAt }, select: { id: true, title: true, authorId: true, author: { select: { id: true, displayName: true, email: true } } } });
      await recordAudit(tx, { data: { actorId: user.id, action: authorId ? 'Giao giảng viên ra đề' : 'Gỡ giảng viên ra đề', entityType: 'Kỳ thi', entityId: id, diff: { previousAuthorId: previous, authorId } } });
      await notifyAuthorChanged(tx, updated, previous, authorId, undefined, user.id);
      return updated;
    });
  }

  @Post(':id/lifecycle') @UseGuards(CsrfGuard)
  lifecycle(@Param('id') id: string, @Body() dto: ExamLifecycleDto, @CurrentUser() user: AuthUser) {
    return this.exams.lifecycle(id, user, dto.action, dto.reason, undefined, dto.confirmScheduleConflicts);
  }

  @Delete(':id') @Roles('TECHNICIAN') @UseGuards(CsrfGuard)
  remove(@Param('id') id: string, @Body() dto: DeleteExamDto, @CurrentUser() user: AuthUser) {
    return this.exams.lifecycle(id, user, 'DELETE', dto.reason, dto.confirmation);
  }

  /** Người tạo xóa kỳ thi nháp của mình. Kỳ thi đã công bố đi qua `DELETE /exams/:id` (chỉ Admin). */
  @Delete(':id/draft') @UseGuards(CsrfGuard)
  async removeDraft(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${id}))`;
      const exam = await tx.exam.findFirst({ where: { id, creatorId: user.id }, include: { _count: { select: { candidates: true, questions: true, attempts: true } } } });
      if (!exam) throw new NotFoundException('Không tìm thấy kỳ thi');
      if (exam.status !== 'DRAFT') throw new ConflictException('Chỉ xóa được kỳ thi đang ở trạng thái nháp');
      if (exam._count.candidates || exam._count.questions || exam._count.attempts) throw new ConflictException('Kỳ thi đã có dữ liệu dự thi, không thể xóa như bản nháp');
      await tx.exam.delete({ where: { id } });
      // Thông báo giao ra đề cũ bị xóa theo kỳ thi; báo người ra đề để họ không tìm một bản nháp không còn.
      await notifyAuthorChanged(tx, exam, exam.authorId, null, 'deleted', user.id);
      await recordAudit(tx, { data: { actorId: user.id, action: 'Xóa kỳ thi nháp', entityType: 'Kỳ thi', entityId: id, diff: { title: exam.title } } });
      return { deleted: true };
    });
  }

  @Post() @UseGuards(CsrfGuard)
  async create(@Body() dto: CreateExamDto, @CurrentUser() user: AuthUser) {
    await this.assertTypePermission(user, dto.type, dto.subjectId, dto.semesterId);
    await this.ensureSubjectAccess(user, dto.subjectId);
    const semester = await this.ensureVerifiedSemester(dto.semesterId);
    const opensAt = new Date(dto.opensAt); const closesAt = new Date(dto.closesAt);
    validateExamCalendar({ ...dto, opensAt, closesAt }, semester, true);
    return this.prisma.exam.create({ data: { ...dto, opensAt, closesAt, creatorId: user.id } });
  }

  @Patch(':id') @UseGuards(CsrfGuard)
  async update(@Param('id') id: string, @Body() { expectedUpdatedAt, ...dto }: UpdateExamDto, @CurrentUser() user: AuthUser) {
    const draft = await this.exams.assertDraft(id, user.id, expectedUpdatedAt);
    ExamsService.assertOrganizer(draft, user);
    this.assertDraftVersion(draft, expectedUpdatedAt);
    await this.assertTypePermission(user, dto.type, dto.subjectId, dto.semesterId);
    await this.ensureSubjectAccess(user, dto.subjectId);
    const opensAt = new Date(dto.opensAt); const closesAt = new Date(dto.closesAt);
    return this.mutateDraft(id, user.id, expectedUpdatedAt, async (tx, updatedAt) => {
      const latest = await tx.exam.findUniqueOrThrow({ where: { id } });
      const semester = await this.ensureVerifiedSemester(dto.semesterId, tx);
      const scheduleChanged = latest.opensAt.getTime() !== opensAt.getTime() || latest.closesAt.getTime() !== closesAt.getTime()
        || latest.mode !== dto.mode || latest.durationSeconds !== dto.durationSeconds || latest.semesterId !== dto.semesterId;
      validateExamCalendar({ ...dto, opensAt, closesAt }, semester, scheduleChanged);
      if (latest.subjectId !== dto.subjectId || latest.semesterId !== dto.semesterId || latest.type !== dto.type) {
        const [selected, scoped] = await Promise.all([tx.examSelection.count({ where: { examId: id } }), tx.examScope.count({ where: { examId: id } })]);
        if (selected || scoped) throw new BadRequestException('Đổi môn học, học kỳ hoặc loại kỳ thi cần xóa câu hỏi và phạm vi đã chọn trước');
      }
      // Đổi môn/học kỳ thì giảng viên ra đề cũ có thể không còn dạy lớp phù hợp: gỡ để Admin giao lại.
      const resetAuthor = latest.authorId && (latest.subjectId !== dto.subjectId || latest.semesterId !== dto.semesterId);
      const updated = await tx.exam.update({ where: { id }, data: { ...dto, opensAt, closesAt, updatedAt, ...(resetAuthor ? { authorId: null } : {}) } });
      if (resetAuthor) await notifyAuthorChanged(tx, updated, latest.authorId, null, 'scope-changed', user.id);
      return updated;
    });
  }

  @Put(':id/rules') @UseGuards(CsrfGuard)
  async rules(@Param('id') id: string, @Body() dto: SetRulesDto, @CurrentUser() user: AuthUser) {
    const exam = await this.assertPaperDraft(id, user, dto.expectedUpdatedAt);
    if (dto.rules.some((rule) => rule.difficulty === 'UNKNOWN')) throw new BadRequestException('Ma trận chỉ dùng độ khó Dễ, Trung bình hoặc Khó');
    if (new Set(dto.rules.map((rule) => rule.difficulty)).size !== dto.rules.length) throw new BadRequestException('Mỗi độ khó chỉ được cấu hình một lần');
    return this.mutateDraft(id, user.id, dto.expectedUpdatedAt, async (tx) => {
      const groups = await tx.question.groupBy({
        by: ['difficulty'], where: { subjectId: exam.subjectId, status: 'APPROVED' }, _count: true,
      });
      const available = new Map(groups.map((group) => [group.difficulty, group._count]));
      const shortages = dto.rules.flatMap(({ difficulty, count }) => {
        const total = available.get(difficulty) ?? 0;
        return total < count ? [{ difficulty, requested: count, available: total, pinned: 0 }] : [];
      });
      assertQuestionAvailability(shortages);
      await tx.examRule.deleteMany({ where: { examId: id } });
      await tx.examRule.createMany({ data: dto.rules.map((rule) => ({ ...rule, examId: id, weight: new Prisma.Decimal(rule.weight) })) });
      return { success: true };
    });
  }

  @Post(':id/generate') @UseGuards(CsrfGuard)
  async generate(@Param('id') id: string, @Body() dto: GenerateExamDto, @CurrentUser() user: AuthUser) {
    const exam = await this.assertPaperDraft(id, user, dto.expectedUpdatedAt);
    const rules = await this.prisma.examRule.findMany({ where: { examId: id } });
    if (!rules.length) throw new BadRequestException('Chưa cấu hình ma trận đề');
    // Câu ghim (chọn tay) được giữ; câu ghim không còn được duyệt hoặc sai môn bị bỏ và báo lại.
    const pinnedRows = dto?.keepPinned === false ? [] : await this.prisma.examSelection.findMany({ where: { examId: id, pinned: true }, include: { question: { select: { difficulty: true, status: true, subjectId: true } } }, orderBy: { baseOrder: 'asc' } });
    const usable = pinnedRows.filter((row) => row.question.status === 'APPROVED' && row.question.subjectId === exam.subjectId);
    const pinned = usable.map((row) => ({ questionId: row.questionId, difficulty: row.question.difficulty, weight: Number(row.weight) }));
    const pool: Record<string, { id: string }[]> = {};
    for (const rule of rules) pool[rule.difficulty] = await this.prisma.question.findMany({ where: { subjectId: exam.subjectId, difficulty: rule.difficulty, status: 'APPROVED' }, select: { id: true }, orderBy: { id: 'asc' } });
    const { picks, shortages } = planAutoFill(rules.map((rule) => ({ difficulty: rule.difficulty, count: rule.count, weight: Number(rule.weight) })), pinned, pool, randomBytes(16).toString('hex'));
    assertQuestionAvailability(shortages);
    const { updatedAt } = await this.replaceSelections(id, user.id, dto.expectedUpdatedAt, picks.map((pick) => ({ questionId: pick.questionId, weight: new Prisma.Decimal(pick.weight), pinned: pick.pinned })));
    return { count: picks.length, pinned: pinned.length, droppedPinned: pinnedRows.length - usable.length, updatedAt };
  }

  /** Đổi một câu trong đề nháp lấy câu ngẫu nhiên khác cùng mức độ khó (giữ vị trí và trọng số). */
  @Post(':id/questions/replace') @UseGuards(CsrfGuard)
  async replaceQuestion(@Param('id') id: string, @Body() dto: ReplaceQuestionDto, @CurrentUser() user: AuthUser) {
    const exam = await this.assertPaperDraft(id, user, dto.expectedUpdatedAt);
    return this.mutateDraft(id, user.id, dto.expectedUpdatedAt, async (tx) => {
      const current = await tx.examSelection.findUnique({ where: { examId_questionId: { examId: id, questionId: dto.questionId } }, include: { question: { select: { difficulty: true } } } });
      if (!current) throw new NotFoundException('Câu hỏi không có trong đề');
      const used = (await tx.examSelection.findMany({ where: { examId: id }, select: { questionId: true } })).map((row) => row.questionId);
      const candidates = await tx.question.findMany({ where: { subjectId: exam.subjectId, difficulty: current.question.difficulty, status: 'APPROVED', id: { notIn: used } }, select: { id: true } });
      if (!candidates.length) throw new BadRequestException({ code: 'NO_REPLACEMENT', message: 'Không còn câu đã duyệt nào cùng mức độ khó để đổi' });
      const [next] = selectRandomQuestions(candidates, 1, randomBytes(8).toString('hex'));
      await tx.examSelection.delete({ where: { examId_questionId: { examId: id, questionId: dto.questionId } } });
      await tx.examSelection.create({ data: { examId: id, questionId: next.id, baseOrder: current.baseOrder, weight: current.weight, pinned: false } });
      return { replaced: dto.questionId, questionId: next.id, remaining: candidates.length - 1 };
    });
  }

  /**
   * Xuất đề: bản nháp lấy từ danh sách câu đã chọn, đề đã công bố lấy từ bản chụp lúc công bố.
   * Người xem được kỳ thi (người tạo, người ra đề) mới xuất được; mỗi lần xuất được ghi nhật ký kèm việc có đáp án hay không.
   */
  @Get(':id/export')
  async exportExam(@Param('id') id: string, @Query() query: ExportExamQueryDto, @CurrentUser() user: AuthUser, @Res({ passthrough: true }) res: Response) {
    const exam = await this.prisma.exam.findFirst({ where: { id, ...ExamsService.accessWhere(user.id) }, include: { subject: true, semester: true, selections: { include: { question: { include: { options: { orderBy: { position: 'asc' } } } } }, orderBy: { baseOrder: 'asc' } }, questions: { include: { options: { orderBy: { position: 'asc' } } }, orderBy: { baseOrder: 'asc' } } } });
    if (!exam) throw new NotFoundException('Không tìm thấy kỳ thi');
    const includeAnswers = query.answers === 'true' || query.format === 'aiken';
    const questions = exam.status === 'DRAFT'
      ? exam.selections.map((item) => ({ content: item.question.content, options: item.question.options.map((o) => ({ content: o.content, isCorrect: o.isCorrect })), difficulty: item.question.difficulty, weight: Number(item.weight), explanation: item.question.explanation }))
      : exam.questions.map((item) => ({ content: item.content, options: item.options.map((o) => ({ content: o.content, isCorrect: o.isCorrect })), difficulty: item.difficultySnapshot, weight: Number(item.weight), explanation: item.explanation }));
    if (!questions.length) throw new BadRequestException('Đề chưa có câu hỏi để xuất');
    const file = await renderExam(query.format, { title: exam.title, subject: exam.subject?.name, semester: exam.semester?.name, durationMinutes: Math.round(exam.durationSeconds / 60), questions, questionsPerAttempt: exam.questionsPerAttempt, includeAnswers, status: exam.status === 'DRAFT' ? 'Bản nháp — chưa công bố' : undefined });
    await recordAudit(this.prisma, { data: { actorId: user.id, action: includeAnswers ? 'Xuất đề thi kèm đáp án' : 'Xuất đề thi', entityType: 'Kỳ thi', entityId: id, diff: { format: query.format, includeAnswers, questionCount: questions.length } } });
    res.set(downloadHeaders(file, `${exam.title}${includeAnswers ? ' - dap an' : ''}`));
    return new StreamableFile(file.buffer);
  }

  /** Danh sách thí sinh đã chốt của kỳ thi (kèm trạng thái làm bài) ra CSV/Excel/PDF/Word. */
  @Get(':id/candidates/export')
  async exportCandidates(@Param('id') id: string, @Query() query: ExportTableQueryDto, @CurrentUser() user: AuthUser, @Res({ passthrough: true }) res: Response) {
    const exam = await this.prisma.exam.findFirst({ where: { id, ...ExamsService.accessWhere(user.id) }, include: { subject: true } });
    if (!exam) throw new NotFoundException('Không tìm thấy kỳ thi');
    const [items, attempts] = await Promise.all([
      this.prisma.examCandidate.findMany({ where: { examId: id }, include: { student: { select: { id: true, displayName: true, email: true, studentProfile: { select: { studentCode: true } } } } }, orderBy: { student: { displayName: 'asc' } } }),
      this.prisma.attempt.findMany({ where: { examId: id }, select: { studentId: true, status: true, score: true }, orderBy: { startedAt: 'desc' } }),
    ]);
    const latest = new Map<string, (typeof attempts)[number]>();
    for (const attempt of attempts) if (!latest.has(attempt.studentId)) latest.set(attempt.studentId, attempt);
    const statusLabel: Record<string, string> = { IN_PROGRESS: 'Đang làm', SUBMITTED: 'Đã nộp', AUTO_SUBMITTED: 'Tự động nộp' };
    const rows = items.map((item, index) => {
      const attempt = latest.get(item.studentId);
      const score = attempt && attempt.status !== 'IN_PROGRESS' && attempt.score !== null ? Number(attempt.score) : '';
      return [index + 1, item.student.studentProfile?.studentCode ?? '', item.student.displayName, item.student.email, item.status === 'ELIGIBLE' ? 'Đủ điều kiện' : 'Đã thu hồi', attempt ? statusLabel[attempt.status] ?? attempt.status : 'Chưa làm', score];
    });
    const file = await renderTable(query.format, { title: `Danh sách thí sinh — ${exam.title}`, subtitle: `${exam.subject.name} · ${items.length} thí sinh · xuất lúc ${new Date().toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })}`, sheetName: 'Thí sinh', headers: ['STT', 'Mã SV', 'Họ và tên', 'Email', 'Quyền dự thi', 'Bài làm', 'Điểm'], rows, widths: [0.5, 1, 2, 2.4, 1.1, 1, 0.6] });
    await recordAudit(this.prisma, { data: { actorId: user.id, action: 'Xuất danh sách thí sinh', entityType: 'Kỳ thi', entityId: id, diff: { format: query.format, count: items.length } } });
    res.set(downloadHeaders(file, `Thi sinh - ${exam.title}`));
    return new StreamableFile(file.buffer);
  }

  @Put(':id/questions') @UseGuards(CsrfGuard)
  async questions(@Param('id') id: string, @Body() dto: SetQuestionsDto, @CurrentUser() user: AuthUser) {
    const exam = await this.assertPaperDraft(id, user, dto.expectedUpdatedAt);
    const ids = dto.questions.map((item) => item.questionId);
    if (new Set(ids).size !== ids.length) throw new BadRequestException('Một câu hỏi không thể được chọn hai lần');
    const count = await this.prisma.question.count({ where: { id: { in: ids }, subjectId: exam.subjectId, status: 'APPROVED' } });
    if (count !== ids.length) throw new BadRequestException('Có câu hỏi chưa duyệt hoặc sai môn');
    const { updatedAt } = await this.replaceSelections(id, user.id, dto.expectedUpdatedAt, dto.questions.map((item) => ({ questionId: item.questionId, weight: new Prisma.Decimal(item.weight), pinned: Boolean(item.pinned) })));
    return { count, updatedAt };
  }

  @Put(':id/questions-per-attempt') @UseGuards(CsrfGuard)
  async questionsPerAttempt(@Param('id') id: string, @Body() dto: SetQuestionsPerAttemptDto, @CurrentUser() user: AuthUser) {
    await this.assertPaperDraft(id, user, dto.expectedUpdatedAt);
    return this.mutateDraft(id, user.id, dto.expectedUpdatedAt, async (tx) => {
      const poolSize = await tx.examSelection.count({ where: { examId: id } });
      assertQuestionsPerAttempt(dto.questionsPerAttempt, poolSize);
      return tx.exam.update({
        where: { id }, data: { questionsPerAttempt: dto.questionsPerAttempt }, select: { questionsPerAttempt: true },
      });
    });
  }

  @Get(':id/scope-preview')
  async scopePreview(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    const exam = await this.exams.owned(id, user.id);
    if (!exam.semesterId || !exam.type) throw new BadRequestException('Kỳ thi chưa được xác nhận loại và học kỳ');
    const where = exam.type === 'CENTRALIZED' ? { subjectId: exam.subjectId, semesterId: exam.semesterId! } : { subjectId: exam.subjectId, semesterId: exam.semesterId!, lecturerId: exam.creatorId };
    const sections = await this.prisma.courseSection.findMany({ where, include: { _count: { select: { enrollments: { where: { status: 'ENROLLED' } } } } }, orderBy: { code: 'asc' } });
    const selected = await this.prisma.examScope.findMany({ where: { examId: id }, select: { sectionId: true } });
    const scopeSections = exam.type === 'CENTRALIZED' && exam.status === 'DRAFT'
      ? sections : sections.filter((section) => selected.some((scope) => scope.sectionId === section.id));
    const enrollments = await this.prisma.enrollment.findMany({ where: { sectionId: { in: scopeSections.map((s) => s.id) }, status: 'ENROLLED', student: { role: 'STUDENT', status: 'ACTIVE' } }, select: { sectionId: true, studentId: true, student: { select: { displayName: true, email: true, studentProfile: { select: { studentCode: true } } } } }, orderBy: { studentId: 'asc' } });
    const codeBySection = new Map(scopeSections.map((section) => [section.id, section.code]));
    const byStudent = new Map<string, { id: string; name: string; email: string; code: string | null; sources: string[] }>();
    for (const item of enrollments) {
      const candidate = byStudent.get(item.studentId) ?? { id: item.studentId, name: item.student.displayName, email: item.student.email, code: item.student.studentProfile?.studentCode ?? null, sources: [] };
      candidate.sources.push(codeBySection.get(item.sectionId) ?? item.sectionId);
      byStudent.set(item.studentId, candidate);
    }
    const candidates = [...byStudent.values()];
    return { sections: scopeSections, availableSections: sections, sectionCount: scopeSections.length, candidateCount: candidates.length, candidates };
  }

  @Put([':id/scope', ':id/assignments']) @UseGuards(CsrfGuard)
  async scope(@Param('id') id: string, @Body() dto: SetAssignmentsDto, @CurrentUser() user: AuthUser) {
    const exam = await this.exams.assertDraft(id, user.id, dto.expectedUpdatedAt); const sectionIds = dto.sectionIds ?? dto.classIds ?? [];
    ExamsService.assertOrganizer(exam, user);
    this.assertDraftVersion(exam, dto.expectedUpdatedAt);
    if (!exam.semesterId || !exam.type) throw new BadRequestException('Kỳ thi chưa được xác nhận loại và học kỳ');
    if (exam.type === 'CENTRALIZED') {
      if (sectionIds.length) throw new BadRequestException('Kỳ thi tập trung tự động lấy toàn bộ lớp học phần, không nhận danh sách thủ công');
      const sections = await this.prisma.courseSection.findMany({ where: { subjectId: exam.subjectId, semesterId: exam.semesterId! }, select: { id: true } });
      const { updatedAt } = await this.replaceScope(id, user.id, dto.expectedUpdatedAt, sections.map((item) => item.id));
      return { count: sections.length, updatedAt };
    }
    if (!sectionIds.length) throw new BadRequestException('Cần chọn ít nhất một lớp học phần');
    if (sectionIds.length > 1) throw new BadRequestException('Mỗi kỳ thi theo lớp chỉ được giao cho một lớp học phần');
    const ownedCount = await this.prisma.courseSection.count({ where: { id: { in: sectionIds }, lecturerId: user.id } });
    if (ownedCount !== sectionIds.length) throw new ForbiddenException('Bạn không phụ trách lớp học phần này');
    const count = await this.prisma.courseSection.count({ where: { id: { in: sectionIds }, subjectId: exam.subjectId, semesterId: exam.semesterId!, lecturerId: user.id } });
    if (count !== sectionIds.length) throw new BadRequestException('Có lớp học phần sai môn hoặc học kỳ');
    const { updatedAt } = await this.replaceScope(id, user.id, dto.expectedUpdatedAt, sectionIds);
    return { count, updatedAt };
  }

  @Get(':id/candidates')
  async candidates(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    await this.exams.owned(id, user.id);
    return { items: await this.prisma.examCandidate.findMany({ where: { examId: id }, include: { student: { select: { id: true, displayName: true, email: true, status: true, studentProfile: true } }, sources: true }, orderBy: { student: { displayName: 'asc' } } }) };
  }

  @Post(':id/candidates/reconcile') @UseGuards(CsrfGuard)
  reconcile(@Param('id') id: string, @Body() dto: ReconcileCandidatesDto, @CurrentUser() user: AuthUser) { return this.exams.reconcileCandidates(id, user, dto); }

  @Post(':id/publish') @UseGuards(CsrfGuard)
  async publish(@Param('id') id: string, @Body() body: PublishExamDto, @CurrentUser() user: AuthUser) { await this.assertPaperDraft(id, user); if (!body?.previewToken) throw new BadRequestException('Hãy xem trước danh sách thí sinh trước khi công bố'); return this.exams.publish(id, user, body.previewToken, body.confirmScheduleConflicts); }

  @Get(':id/publish-preview')
  async publishPreview(@Param('id') id: string, @CurrentUser() user: AuthUser) { await this.assertPaperDraft(id, user); return this.exams.previewPublish(id, user); }

  private async ensureVerifiedSemester(id: string, db: Prisma.TransactionClient = this.prisma) {
    const semester = await db.semester.findUnique({ where: { id } });
    if (!semester?.mappingVerified) throw new BadRequestException('Học kỳ chưa tồn tại hoặc chưa được xác nhận bởi quản trị viên');
    return semester;
  }

  private async assertTypePermission(user: AuthUser, type: CreateExamDto['type'], subjectId: string, semesterId: string) {
    if (type === 'CENTRALIZED' && user.role !== 'TECHNICIAN') throw new ForbiddenException('Chỉ Admin được tạo kỳ thi tập trung');
    if (type === 'CLASS_BASED' && user.role !== 'LECTURER') throw new ForbiddenException('Kỳ thi theo lớp học phần do giảng viên phụ trách tạo');
    if (user.role === 'LECTURER' && !(await this.prisma.courseSection.findFirst({ where: { lecturerId: user.id, subjectId, semesterId } }))) throw new ForbiddenException('Bạn không phụ trách lớp học phần phù hợp trong học kỳ này');
  }

  /** Kỳ thi nháp mà người gọi được soạn đề (xem `ExamsService.assertPaperEditor`). */
  private async assertPaperDraft(id: string, user: AuthUser, expectedUpdatedAt?: string) {
    const exam = await this.exams.assertDraft(id, user.id, expectedUpdatedAt);
    ExamsService.assertPaperEditor(exam, user);
    await this.ensureSubjectAccess(user, exam.subjectId);
    if (expectedUpdatedAt !== undefined) this.assertDraftVersion(exam, expectedUpdatedAt);
    return exam;
  }

  private assertDraftVersion(exam: { updatedAt: Date }, expectedUpdatedAt: string) {
    if (Date.parse(expectedUpdatedAt) !== exam.updatedAt.getTime()) throw examChanged();
  }

  private async ensureSubjectAccess(user: AuthUser, subjectId: string) { return user.role === 'TECHNICIAN' ? this.questionsService.ensureSubject(subjectId) : this.questionsService.ensureSubjectAccess(user.id, subjectId); }
  private async mutateDraft<T extends object>(examId: string, userId: string, expectedUpdatedAt: string, action: (tx: Prisma.TransactionClient, updatedAt: Date) => Promise<T>) {
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${examId}))`;
      const previous = new Date(expectedUpdatedAt);
      const updatedAt = nextUpdatedAt(previous);
      const result = await tx.exam.updateMany({
        where: { id: examId, ...ExamsService.accessWhere(userId), status: 'DRAFT', updatedAt: previous },
        data: { updatedAt },
      });
      if (!result.count) throw examChanged();
      return { ...await action(tx, updatedAt), updatedAt };
    });
  }
  private replaceSelections(examId: string, userId: string, expectedUpdatedAt: string, items: { questionId: string; weight: Prisma.Decimal; pinned?: boolean }[]) {
    return this.mutateDraft(examId, userId, expectedUpdatedAt, async (tx) => {
      await tx.examSelection.deleteMany({ where: { examId } });
      return tx.examSelection.createMany({ data: items.map((item, baseOrder) => ({ examId, questionId: item.questionId, weight: item.weight, baseOrder, pinned: item.pinned ?? false })) });
    });
  }
  private replaceScope(examId: string, userId: string, expectedUpdatedAt: string, sectionIds: string[]) {
    return this.mutateDraft(examId, userId, expectedUpdatedAt, async (tx) => {
      await tx.examScope.deleteMany({ where: { examId } });
      return tx.examScope.createMany({ data: sectionIds.map((sectionId) => ({ examId, sectionId })) });
    });
  }
}
