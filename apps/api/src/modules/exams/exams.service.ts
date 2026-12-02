import { recordAudit } from '../../shared/audit-log';
import { isFrozen, isExpired } from '@examai/contracts/exam-freeze';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';
import { PrismaService } from '../../prisma/prisma.service';
import type { AuthUser } from '../../shared/auth.types';
import type { ReconcileCandidatesDto } from './dto';
import { validateExamCalendar } from './exam-schedule';
import { AttemptsService } from '../attempts/attempts.service';
import { assessQuestionQuality, nearDuplicatePairs } from '../questions/question-quality';
import { notifyAuthorChanged, notifyExamPublished, notifyLifecycle, notifyRosterChanged } from '../notifications/notices';
import { isTransactionConflict, retryOnTransactionConflict } from '../../shared/transaction-conflict';
import { nextUpdatedAt } from '../../shared/edit-version';
import { checkScheduleConflicts, lockScheduleWrites, responsibleLecturers } from './schedule-conflicts';

const SCHEDULE_WRITE_TIMEOUT_MS = 60_000;

export function examChanged() {
  return new ConflictException({ code: 'EXAM_CHANGED', message: 'Dữ liệu kỳ thi đã thay đổi. Hãy tải lại bản mới trước khi lưu.' });
}

export function assertQuestionsPerAttempt(count: number | null | undefined, poolSize: number) {
  if (count == null) return;
  if (!Number.isInteger(count) || count < 1 || count > poolSize)
    throw new BadRequestException({ code: 'EXAM_QUESTION_POOL_SIZE', message: `Số câu mỗi đề phải từ 1 đến số câu trong tập đề. Tập đề hiện có ${poolSize} câu.` });
}

@Injectable()
export class ExamsService {
  constructor(private readonly prisma: PrismaService) {}

  async lifecycle(id: string, actor: AuthUser, action: 'DRAIN' | 'FORCE' | 'PAUSE' | 'RESUME' | 'DELETE' | 'FREEZE' | 'UNFREEZE', reason: string, confirmation?: string, confirmScheduleConflicts?: boolean) {
    if (reason.trim().length < 3) throw new BadRequestException('Cần nhập lý do ít nhất 3 ký tự');
    const run = () => this.prisma.$transaction(async (tx) => {
      if (action === 'UNFREEZE') await lockScheduleWrites(tx);
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${id}))`;
      const exam = await tx.exam.findUnique({ where: { id } });
      if (!exam) throw new NotFoundException('Không tìm thấy kỳ thi');
      if (actor.role !== 'TECHNICIAN' && (actor.role !== 'LECTURER' || (exam.creatorId !== actor.id && exam.authorId !== actor.id) || exam.mode !== 'ASYNCHRONOUS' || action === 'DELETE')) throw new ForbiddenException('Bạn không có quyền thực hiện thao tác này');
      if (action === 'DELETE' && confirmation !== exam.title) throw new BadRequestException('Nhập chính xác tên kỳ thi để xác nhận xóa toàn bộ dữ liệu');
      // Kỳ thi đang mở có thể còn bài đang làm: phải đóng (DRAIN/FORCE) hoặc chờ hết lịch trước khi xóa.
      if (action === 'DELETE' && exam.status === 'PUBLISHED' && !isExpired(exam.closesAt, exam, new Date())) throw new ConflictException('Kỳ thi đang mở. Hãy đóng kỳ thi trước khi xóa');
      if (isFrozen(exam) && ['PAUSE', 'RESUME', 'DRAIN', 'FREEZE'].includes(action)) throw new ConflictException('Kỳ thi đang tạm dừng. Hãy tiếp tục kỳ thi trước.');
      if (action === 'UNFREEZE' && !isFrozen(exam)) throw new ConflictException('Kỳ thi không đang tạm dừng');
      if (action !== 'DELETE') {
        if (exam.status === 'DRAFT') throw new ConflictException('Kỳ thi chưa công bố');
        if ((action === 'RESUME' || action === 'PAUSE') && exam.status !== 'PUBLISHED') throw new ConflictException('Kỳ thi đã đóng vĩnh viễn');
        if (action === 'RESUME' && (!exam.admissionPaused || isExpired(exam.closesAt, exam, new Date()))) throw new ConflictException('Kỳ thi không tạm dừng hoặc đã hết lịch thi');
      }
      // Serialize against saves/submits and acquire attempt locks in stable order.
      const attempts = await tx.$queryRaw<Array<{ id: string; studentId: string; examId: string; status: 'IN_PROGRESS' | 'SUBMITTED' | 'AUTO_SUBMITTED'; deadlineAt: Date }>>`SELECT "id", "studentId", "examId", "status", "deadlineAt" FROM "Attempt" WHERE "examId" = ${id}::uuid ORDER BY "id" FOR UPDATE`;
      const [clock] = await tx.$queryRaw<Array<{ now: Date }>>`SELECT clock_timestamp() AS now`;
      let extendedSeconds = 0;
      let extendedAttempts = 0;
      let closesAt = exam.closesAt;
      if (action === 'FREEZE' && (exam.status !== 'PUBLISHED' || isExpired(exam.closesAt, exam, clock.now))) throw new ConflictException('Kỳ thi đã đóng');
      if (action === 'UNFREEZE') {
        extendedSeconds = Math.max(0, Math.ceil((clock.now.getTime() - exam.frozenAt!.getTime()) / 1000));
        closesAt = new Date(exam.closesAt.getTime() + extendedSeconds * 1000);
        if (exam.status === 'PUBLISHED' && extendedSeconds) {
          const candidates = await tx.examCandidate.findMany({ where: { examId: id, status: 'ELIGIBLE' }, select: { studentId: true } });
          const scopes = exam.type === 'CLASS_BASED' ? await tx.examScope.findMany({ where: { examId: id }, select: { section: { select: { lecturerId: true } } } }) : [];
          await checkScheduleConflicts(tx, { ...exam, closesAt }, actor.id, confirmScheduleConflicts, candidates.map(({ studentId }) => studentId), responsibleLecturers(exam, scopes.map(({ section }) => section)));
        }
        for (const attempt of attempts.filter(a => a.status === 'IN_PROGRESS')) {
          await tx.attempt.update({ where: { id: attempt.id }, data: { deadlineAt: new Date(attempt.deadlineAt.getTime() + extendedSeconds * 1000), frozenSecondsTotal: { increment: extendedSeconds }, lastHeartbeatAt: clock.now } });
          extendedAttempts++;
        }
      }
      let finalized = 0;
      if (action === 'FORCE') {
        const [clock] = await tx.$queryRaw<Array<{ now: Date }>>`SELECT clock_timestamp() AS now`;
        for (const attempt of attempts.filter((a) => a.status === 'IN_PROGRESS')) {
          await new AttemptsService(this.prisma).finalizeLocked(tx, attempt, 'AUTO_SUBMITTED', clock.now, true);
          finalized++;
        }
      }
      if (action === 'DELETE') {
        await tx.proctoringEvent.deleteMany({ where: { attempt: { examId: id } } });
        await tx.attemptAnswer.deleteMany({ where: { attemptQuestion: { attempt: { examId: id } } } });
        await tx.attemptOptionOrder.deleteMany({ where: { attemptQuestion: { attempt: { examId: id } } } });
        await tx.attemptQuestion.deleteMany({ where: { attempt: { examId: id } } });
        await tx.attempt.deleteMany({ where: { examId: id } });
        await tx.candidateEnrollmentSource.deleteMany({ where: { candidate: { examId: id } } });
        await tx.examCandidate.deleteMany({ where: { examId: id } });
        await tx.examQuestionOption.deleteMany({ where: { examQuestion: { examId: id } } });
        await tx.examQuestion.deleteMany({ where: { examId: id } });
        await tx.examSelection.deleteMany({ where: { examId: id } });
        await tx.examRule.deleteMany({ where: { examId: id } });
        await tx.examScope.deleteMany({ where: { examId: id } });
        await tx.exam.delete({ where: { id } });
        await notifyAuthorChanged(tx, exam, exam.authorId, null, 'deleted', actor.id);
      } else {
        const changes = action === 'FREEZE' ? { frozenAt: clock.now }
          : action === 'UNFREEZE' ? { frozenAt: null, closesAt, frozenSecondsTotal: { increment: extendedSeconds } }
          : action === 'PAUSE' || action === 'RESUME' ? { admissionPaused: action === 'PAUSE' }
          : { status: 'CLOSED' as const, admissionPaused: false, frozenAt: null };
        await tx.exam.update({ where: { id }, data: { ...changes, updatedAt: nextUpdatedAt(exam.updatedAt) } });
      }
      const audit = await recordAudit(tx, { data: { actorId: actor.id, action: `EXAM_${action}`, entityType: 'Kỳ thi', entityId: id, diff: { reason: reason.trim(), previousStatus: exam.status, attemptCount: attempts.length, finalized, extendedSeconds, extendedAttempts } } });
      // Kỳ thi bị xóa thì thông báo về nó cũng bị xóa theo (FK cascade); chỉ báo khi kỳ thi còn tồn tại.
      if (action !== 'DELETE') await notifyLifecycle(tx, exam, action, actor.id, audit.id, { frozenAt: exam.frozenAt ?? clock.now, extendedSeconds });
      return { success: true, action, finalized, extendedSeconds, extendedAttempts };
    }, { timeout: SCHEDULE_WRITE_TIMEOUT_MS, isolationLevel: action === 'UNFREEZE' ? Prisma.TransactionIsolationLevel.Serializable : undefined });
    return action === 'UNFREEZE' ? retryOnTransactionConflict(run) : run();
  }

  /** Người tạo kỳ thi hoặc giảng viên được giao ra đề (kỳ thi tập trung) đều được xem kỳ thi. */
  static accessWhere(userId: string): Prisma.ExamWhereInput {
    return { OR: [{ creatorId: userId }, { authorId: userId }] };
  }

  async owned(id: string, userId: string, include?: Prisma.ExamInclude) {
    const exam = await this.prisma.exam.findFirst({ where: { id, ...ExamsService.accessWhere(userId) }, include });
    if (!exam) throw new NotFoundException('Không tìm thấy kỳ thi');
    return exam;
  }

  async assertDraft(id: string, userId: string, expectedUpdatedAt?: string) {
    const exam = await this.owned(id, userId);
    if (exam.status !== 'DRAFT' && expectedUpdatedAt && Date.parse(expectedUpdatedAt) !== exam.updatedAt.getTime()) throw examChanged();
    if (exam.status !== 'DRAFT') throw new ConflictException('Kỳ thi đã công bố không thể sửa');
    return exam;
  }

  /** Thông tin, lịch thi, phạm vi và người ra đề chỉ do người tạo kỳ thi sửa. */
  static assertOrganizer(exam: { creatorId: string }, actor: AuthUser) {
    if (exam.creatorId !== actor.id) throw new ForbiddenException('Chỉ người tạo kỳ thi được sửa thông tin và phạm vi dự thi');
  }

  /**
   * Người soạn đề và công bố: kỳ thi theo lớp là giảng viên tạo kỳ thi; kỳ thi tập trung là giảng viên được Admin giao.
   * Admin không bao giờ soạn đề.
   */
  static assertPaperEditor(exam: { type: string | null; creatorId: string; authorId: string | null }, actor: AuthUser) {
    if (actor.role === 'TECHNICIAN') throw new ForbiddenException('Admin không soạn đề; hãy giao giảng viên ra đề cho kỳ thi');
    if (actor.role !== 'LECTURER') throw new ForbiddenException('Bạn không có quyền soạn đề kỳ thi này');
    if (exam.type === 'CENTRALIZED') {
      if (exam.authorId !== actor.id) throw new ForbiddenException('Bạn không phải giảng viên được giao ra đề kỳ thi này');
    } else if (exam.creatorId !== actor.id) throw new ForbiddenException('Kỳ thi theo lớp học phần do giảng viên tạo kỳ thi ra đề');
  }

  /** Giảng viên ra đề kỳ thi tập trung phải đang dạy một lớp học phần của đúng môn và học kỳ. */
  static async assertAuthorTeaches(client: Prisma.TransactionClient | PrismaService, lecturerId: string, subjectId: string, semesterId: string) {
    const section = await client.courseSection.findFirst({ where: { lecturerId, subjectId, semesterId, lecturer: { role: 'LECTURER', status: 'ACTIVE' } }, select: { id: true } });
    if (!section) throw new BadRequestException('Giảng viên ra đề không còn dạy lớp học phần nào của môn trong học kỳ này');
  }

  private async publishSnapshot(tx: Prisma.TransactionClient, id: string, actor: AuthUser) {
    const exam = await tx.exam.findFirst({ where: { id, ...ExamsService.accessWhere(actor.id), status: 'DRAFT' }, include: { selections: { include: { question: { include: { options: { orderBy: { position: 'asc' } } } } }, orderBy: { baseOrder: 'asc' } }, rules: true, scopes: { include: { section: true } }, semester: true } });
    if (!exam) throw new ConflictException('Kỳ thi không còn ở trạng thái nháp');
    if (!exam.type || !exam.semesterId || !exam.semester?.mappingVerified) throw new BadRequestException('Loại kỳ thi hoặc học kỳ chưa được xác nhận');
    ExamsService.assertPaperEditor(exam, actor);
    if (exam.type === 'CENTRALIZED') await ExamsService.assertAuthorTeaches(tx, actor.id, exam.subjectId, exam.semesterId);
    validateExamCalendar(exam, exam.semester, true);
    if (!exam.selections.length) throw new BadRequestException('Kỳ thi chưa có câu hỏi');
    assertQuestionsPerAttempt(exam.questionsPerAttempt, exam.selections.length);
    if (exam.selections.some((item) => item.question.status !== 'APPROVED' || item.question.subjectId !== exam.subjectId || Number(item.weight) <= 0)) throw new BadRequestException('Có câu hỏi hoặc trọng số không hợp lệ để công bố');
    this.assertQuestionQuality(exam.selections.map((item) => item.question));
    const sections = exam.type === 'CENTRALIZED'
      ? await tx.courseSection.findMany({ where: { subjectId: exam.subjectId, semesterId: exam.semesterId }, select: { id: true, code: true, name: true, lecturerId: true, subjectId: true, semesterId: true }, orderBy: { code: 'asc' } })
      : exam.scopes.map((scope) => scope.section);
    if (exam.type === 'CLASS_BASED' && sections.some((section) => section.subjectId !== exam.subjectId || section.semesterId !== exam.semesterId || section.lecturerId !== actor.id)) throw new BadRequestException('Lớp học phần không còn thuộc đúng môn, học kỳ hoặc giảng viên');
    if (!sections.length) throw new BadRequestException('Phạm vi kỳ thi không có lớp học phần');
    if (exam.type === 'CLASS_BASED' && sections.length > 1) throw new BadRequestException('Mỗi kỳ thi theo lớp chỉ được giao cho một lớp học phần');
    const enrollments = await tx.enrollment.findMany({ where: { sectionId: { in: sections.map((section) => section.id) }, status: 'ENROLLED', student: { role: 'STUDENT', status: 'ACTIVE' } }, select: { sectionId: true, studentId: true, student: { select: { displayName: true, email: true, studentProfile: { select: { studentCode: true } } } } }, orderBy: [{ studentId: 'asc' }, { sectionId: 'asc' }] });
    const candidates = [...new Map(enrollments.map((item) => [item.studentId, { id: item.studentId, name: item.student.displayName, email: item.student.email, code: item.student.studentProfile?.studentCode ?? null }])).values()];
    if (!candidates.length) throw new BadRequestException('Không có sinh viên đủ điều kiện trong phạm vi kỳ thi');
    const token = createHash('sha256').update(JSON.stringify({
      exam: [exam.id, exam.updatedAt, exam.title, exam.authorId, exam.subjectId, exam.semesterId, exam.type, exam.mode, exam.opensAt, exam.closesAt, exam.durationSeconds, exam.maxAttempts, exam.shuffleQuestions, exam.shuffleOptions, exam.questionsPerAttempt],
      semester: exam.semester.mappingVerified,
      selections: exam.selections.map((item) => [item.questionId, item.baseOrder, item.weight.toString(), item.question.version, item.question.status, item.question.subjectId, item.question.content, item.question.explanation, item.question.context, item.question.options.map((option) => [option.id, option.position, option.content, option.isCorrect])]),
      rules: exam.rules.map((item) => [item.difficulty, item.count, item.weight.toString()]).sort(),
      sections: sections.map((section) => [section.id, section.lecturerId]).sort(),
      enrollments: enrollments.map((item) => [item.sectionId, item.studentId]),
    })).digest('hex');
    return { token, sectionCount: sections.length, questionCount: exam.selections.length, candidateCount: candidates.length, candidates, sections: sections.map((section) => ({ id: section.id, code: section.code, name: section.name })) };
  }

  async previewPublish(id: string, actor: AuthUser) {
    return retryOnTransactionConflict(() => this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${id}))`;
      return this.publishSnapshot(tx, id, actor);
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }));
  }

  async publish(id: string, actor: AuthUser, previewToken?: string, confirmScheduleConflicts?: boolean) {
    try {
      return await retryOnTransactionConflict(() => this.prisma.$transaction(async (tx) => {
          await lockScheduleWrites(tx);
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${id}))`;
          const exam = await tx.exam.findFirst({
            where: { id, ...ExamsService.accessWhere(actor.id), status: 'DRAFT' },
            include: {
              selections: { orderBy: { baseOrder: 'asc' }, include: { question: { include: { options: { orderBy: { position: 'asc' } } } } } },
              scopes: { include: { section: true } },
            },
          });
          if (!exam) throw new ConflictException('Kỳ thi không còn ở trạng thái nháp');
          if (previewToken && (await this.publishSnapshot(tx, id, actor)).token !== previewToken) throw new ConflictException('Dữ liệu kỳ thi đã thay đổi; hãy xem trước lại trước khi công bố');
          if (!exam.type) throw new BadRequestException('Loại kỳ thi lịch sử chưa được xác nhận');
          if (!exam.semesterId) throw new BadRequestException('Kỳ thi lịch sử chưa được ánh xạ học kỳ');
          const semester = await tx.semester.findUnique({ where: { id: exam.semesterId } });
          if (!semester?.mappingVerified) throw new BadRequestException('Học kỳ chưa được xác nhận mapping');
          ExamsService.assertPaperEditor(exam, actor);
          if (exam.type === 'CENTRALIZED') await ExamsService.assertAuthorTeaches(tx, actor.id, exam.subjectId, exam.semesterId);
          if (!exam.selections.length) throw new BadRequestException('Kỳ thi chưa có câu hỏi');
          assertQuestionsPerAttempt(exam.questionsPerAttempt, exam.selections.length);
          validateExamCalendar(exam, semester, true);
          if (exam.selections.some((item) => item.question.status !== 'APPROVED' || item.question.subjectId !== exam.subjectId)) throw new BadRequestException('Có câu hỏi không còn hợp lệ để công bố');
          this.assertQuestionQuality(exam.selections.map((item) => item.question));

          if (exam.type === 'CENTRALIZED') {
            const allSections = await tx.courseSection.findMany({ where: { subjectId: exam.subjectId, semesterId: exam.semesterId }, select: { id: true } });
            await tx.examScope.deleteMany({ where: { examId: id } });
            if (allSections.length) await tx.examScope.createMany({ data: allSections.map((section) => ({ examId: id, sectionId: section.id })) });
            exam.scopes = allSections.map((section) => ({ examId: id, sectionId: section.id, section: null as never }));
          } else {
            if (!exam.scopes.length) throw new BadRequestException('Kỳ thi chưa được giao lớp học phần');
            if (exam.scopes.some((item) => item.section.subjectId !== exam.subjectId || item.section.semesterId !== exam.semesterId || item.section.lecturerId !== actor.id)) throw new BadRequestException('Lớp học phần không còn thuộc đúng môn, học kỳ hoặc giảng viên');
          }
          const sectionIds = exam.scopes.map((item) => item.sectionId);
          if (!sectionIds.length) throw new BadRequestException('Phạm vi kỳ thi không có lớp học phần');
          const enrollmentRows = await tx.enrollment.findMany({ where: { sectionId: { in: sectionIds }, status: 'ENROLLED', student: { role: 'STUDENT', status: 'ACTIVE' } }, select: { sectionId: true, studentId: true } });
          const studentIds = [...new Set(enrollmentRows.map((row) => row.studentId))];
          if (!studentIds.length) throw new BadRequestException('Không có sinh viên đủ điều kiện trong phạm vi kỳ thi');
          await checkScheduleConflicts(tx, exam, actor.id, confirmScheduleConflicts, studentIds, responsibleLecturers(exam, exam.type === 'CLASS_BASED' ? exam.scopes.map(({ section }) => section) : []));

          for (const studentId of studentIds) await tx.examCandidate.upsert({ where: { examId_studentId: { examId: id, studentId } }, create: { examId: id, studentId }, update: { status: 'ELIGIBLE', revokedAt: null, reason: null } });
          const candidates = await tx.examCandidate.findMany({ where: { examId: id, studentId: { in: studentIds } }, select: { id: true, studentId: true } });
          const candidateByStudent = new Map(candidates.map((item) => [item.studentId, item.id]));
          await tx.candidateEnrollmentSource.createMany({ data: enrollmentRows.map((row) => ({ candidateId: candidateByStudent.get(row.studentId)!, sectionId: row.sectionId, studentId: row.studentId })), skipDuplicates: true });

          for (const item of exam.selections) await tx.examQuestion.create({ data: { examId: exam.id, originalQuestionId: item.question.id, originalQuestionVersion: item.question.version, content: item.question.content, contentHtml: item.question.contentHtml, explanation: item.question.explanation, explanationHtml: item.question.explanationHtml, context: item.question.context, difficultySnapshot: item.question.difficulty, weight: item.weight, baseOrder: item.baseOrder, shuffleOptions: exam.shuffleOptions, source: item.question.source, license: item.question.license, options: { create: item.question.options.map((option) => ({ content: option.content, contentHtml: option.contentHtml, position: option.position, isCorrect: option.isCorrect, fixedPosition: option.fixedPosition })) } } });
          await recordAudit(tx, { data: { actorId: actor.id, action: 'Công bố kỳ thi và chốt danh sách thí sinh', entityType: 'Kỳ thi', entityId: id, diff: { type: exam.type, sectionCount: sectionIds.length, candidateCount: studentIds.length } } });
          await notifyExamPublished(tx, exam, studentIds, actor.id);
          return tx.exam.update({ where: { id }, data: { status: 'PUBLISHED', publishedAt: new Date(), updatedAt: nextUpdatedAt(exam.updatedAt) }, include: { _count: { select: { scopes: true, candidates: true, questions: true } } } });
        }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: SCHEDULE_WRITE_TIMEOUT_MS }));
    } catch (error) {
      if (isTransactionConflict(error)) throw new ConflictException('Không thể công bố do dữ liệu thay đổi đồng thời');
      throw error;
    }
  }

  private assertQuestionQuality(questions: { id: string; content: string; context: string | null; source: string; difficulty: string; options: { content: string; isCorrect: boolean }[] }[]) {
    const labels = new Map(questions.map(({ id, content }, index) => {
      const characters = Array.from(content.replace(/\s+/gu, ' ').trim());
      const excerpt = characters.length <= 80 ? characters.join('') : `${characters.slice(0, 79).join('')}…`;
      return [id, `Câu ${index + 1} «${excerpt}»`];
    }));
    const issues = questions.flatMap((question) => assessQuestionQuality(question)
      .filter((issue) => issue.severity === 'ERROR')
      .map((issue) => ({ questionId: question.id, message: `${labels.get(question.id)} — ${issue.message}` })));
    for (const pair of nearDuplicatePairs(questions)) {
      const second = labels.get(pair.secondId)?.replace(/^Câu/u, 'câu');
      issues.push({
        questionId: pair.firstId,
        message: `${labels.get(pair.firstId)} ${pair.similarity === 1 ? 'trùng' : 'gần trùng'} với ${second}`,
      });
    }
    if (issues.length) throw new BadRequestException({
      code: 'EXAM_QUESTION_QUALITY',
      message: `Cần xử lý câu hỏi trước khi công bố. ${issues[0].message}`,
      details: { issues },
    });
  }

  async reconcileCandidates(id: string, actor: AuthUser, dto: ReconcileCandidatesDto) {
    if (!dto.reason.trim()) throw new BadRequestException('Cần nhập lý do điều chỉnh');
    return retryOnTransactionConflict(() => this.prisma.$transaction(async (tx) => {
    if (!dto.preview) await lockScheduleWrites(tx);
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${id}))`;
    const exam = await tx.exam.findFirst({ where: { id, ...ExamsService.accessWhere(actor.id) }, include: { scopes: true } });
    if (!exam) throw new NotFoundException('Không tìm thấy kỳ thi');
    if (exam.status !== 'PUBLISHED') throw new ConflictException('Chỉ điều chỉnh danh sách sau khi công bố');
    const [clock] = await tx.$queryRaw<{ now: Date }[]>`SELECT clock_timestamp() AS now`;
    if (clock.now >= exam.opensAt) throw new ConflictException('Đã đến giờ mở thi, danh sách thí sinh đã khóa');
    const sectionIds = exam.scopes.map((scope) => scope.sectionId);
    const rows = await tx.enrollment.findMany({ where: { sectionId: { in: sectionIds }, status: 'ENROLLED', student: { role: 'STUDENT', status: 'ACTIVE' } }, select: { sectionId: true, studentId: true } });
    const desired = [...new Set(rows.map((row) => row.studentId))];
    const existing = await tx.examCandidate.findMany({ where: { examId: id } });
    const attempted = new Set((await tx.attempt.findMany({ where: { examId: id }, distinct: ['studentId'], select: { studentId: true } })).map((item) => item.studentId));
    const existingByStudent = new Map(existing.map((item) => [item.studentId, item]));
    const add = desired.filter((studentId) => existingByStudent.get(studentId)?.status !== 'ELIGIBLE');
    const revoke = existing.filter((item) => item.status === 'ELIGIBLE' && !desired.includes(item.studentId) && !attempted.has(item.studentId)).map((item) => item.studentId);
    const retainedBecauseAttempted = existing.filter((item) => !desired.includes(item.studentId) && attempted.has(item.studentId)).map((item) => item.studentId);
    const diff = { add, revoke, retainedBecauseAttempted };
    const previewToken = createHash('sha256').update(JSON.stringify({
      examId: id,
      opensAt: exam.opensAt,
      closesAt: exam.closesAt,
      sources: rows.map((row) => `${row.sectionId}:${row.studentId}`).sort(),
      candidates: existing.map((item) => `${item.studentId}:${item.status}`).sort(),
      attempted: [...attempted].sort(),
    })).digest('hex');
    if (dto.preview) return { ...diff, previewToken };
    if (dto.previewToken !== previewToken) throw new ConflictException('Danh sách đã thay đổi hoặc chưa xem trước; hãy xem lại chênh lệch trước khi xác nhận');
      await checkScheduleConflicts(tx, exam, actor.id, dto.confirmScheduleConflicts, add);
      for (const studentId of add) await tx.examCandidate.upsert({ where: { examId_studentId: { examId: id, studentId } }, create: { examId: id, studentId }, update: { status: 'ELIGIBLE', revokedAt: null, reason: null } });
      if (revoke.length) await tx.examCandidate.updateMany({ where: { examId: id, studentId: { in: revoke } }, data: { status: 'REVOKED', revokedAt: new Date(), reason: dto.reason } });
      const candidates = await tx.examCandidate.findMany({ where: { examId: id, studentId: { in: desired } }, select: { id: true, studentId: true } });
      const byStudent = new Map(candidates.map((item) => [item.studentId, item.id]));
      await tx.candidateEnrollmentSource.createMany({ data: rows.filter((row) => byStudent.has(row.studentId)).map((row) => ({ candidateId: byStudent.get(row.studentId)!, sectionId: row.sectionId, studentId: row.studentId })), skipDuplicates: true });
      await recordAudit(tx, { data: { actorId: actor.id, action: 'Điều chỉnh danh sách thí sinh', entityType: 'Kỳ thi', entityId: id, diff: { ...diff, reason: dto.reason } } });
      await notifyRosterChanged(tx, exam, add, revoke, actor.id, undefined, add.filter(studentId => existingByStudent.has(studentId)));
      return diff;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: dto.preview ? undefined : SCHEDULE_WRITE_TIMEOUT_MS }));
  }
}
