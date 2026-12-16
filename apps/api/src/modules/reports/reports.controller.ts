import { isExpired } from '@examai/contracts/exam-freeze';
import {
  BadRequestException,
  Body,
  Controller,
  Get,
  NotFoundException,
  Param,
  Post,
  Query,
  Res,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { ApiOkResponse, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { ExamStatus, ExamType } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { CurrentUser, Roles } from '../../shared/auth.decorators';
import { AuthGuard } from '../../shared/auth.guard';
import type { AuthUser } from '../../shared/auth.types';
import { CsrfGuard } from '../../shared/csrf.guard';
import { RolesGuard } from '../../shared/roles.guard';
import { ExamsService } from '../exams/exams.service';
import { PublishResultsDto } from './dto';
import { analyzeQuestionMetrics, MIN_QUESTION_RESPONSES } from './question-analysis';
import { auditSnapshotQuality } from './snapshot-quality';
import { performance, queueInsight, visibleInsight } from '../ai/insights';
import { notifyResultsPublished } from '../notifications/notices';
import { downloadHeaders, renderTable } from '../../shared/documents/write';

@ApiTags('reports')
@Controller('exams/:id')
@UseGuards(AuthGuard, RolesGuard)
@Roles('TECHNICIAN', 'LECTURER')
export class ReportsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly exams: ExamsService,
  ) {}

  private async assertReadAccess(id: string, user: AuthUser) {
    const exam = await this.prisma.exam.findFirst({ where: { id, ...(user.role === 'TECHNICIAN' ? {} : { OR: [{ creatorId: user.id }, { authorId: user.id }] }) }, select: { id: true, questionsPerAttempt: true } });
    if (!exam) throw new NotFoundException('Không tìm thấy kỳ thi trong phạm vi báo cáo');
    return exam;
  }

  @Get('attempts')
  async attempts(@Param('id') id: string, @CurrentUser() user: AuthUser, @Query('page') pageQuery?: string, @Query('limit') limitQuery?: string) {
    await this.assertReadAccess(id, user);
    const parsePage = (value: string | undefined, fallback: number, max: number) => {
      if (value === undefined) return fallback;
      if (!/^\d+$/.test(value) || Number(value) < 1 || Number(value) > max) throw new BadRequestException('Tham số phân trang không hợp lệ');
      return Number(value);
    };
    const page = parsePage(pageQuery, 1, 1_000_000);
    const limit = parsePage(limitQuery, 10, 100);
    const where = { examId: id };
    const [total, pageItems] = await this.prisma.$transaction([
      this.prisma.attempt.count({ where }),
      this.prisma.attempt.findMany({
          where,
          select: {
            id: true,
            status: true,
            startedAt: true,
            deadlineAt: true,
            submittedAt: true,
            correctCount: true,
            score: true,
            student: { select: { id: true, email: true, displayName: true } },
            questions: { select: { timeSpentSeconds: true } },
          },
          orderBy: { startedAt: 'asc' },
          skip: (page - 1) * limit,
          take: limit,
        }),
    ]);
    const currentPage = Math.min(page, Math.max(1, Math.ceil(total / limit)));
    const items = currentPage === page ? pageItems : await this.prisma.attempt.findMany({
      where,
      select: { id: true, status: true, startedAt: true, deadlineAt: true, submittedAt: true, correctCount: true, score: true, student: { select: { id: true, email: true, displayName: true } }, questions: { select: { timeSpentSeconds: true } } },
      orderBy: { startedAt: 'asc' }, skip: (currentPage - 1) * limit, take: limit,
    });
    return {
      items: items.map(({ questions, ...item }) => ({
            ...item,
            totalTimeSeconds: questions.reduce(
              (sum, question) => sum + question.timeSpentSeconds,
              0,
            ),
          })),
      pagination: { page: currentPage, limit, total, pageCount: Math.ceil(total / limit) },
    };
  }

  private async snapshotForReview(id: string, questionId: string, user: AuthUser) {
    const snapshot = await this.prisma.examQuestion.findFirst({ where: { examId: id, id: questionId,
      exam: { OR: [{ creatorId: user.id }, { authorId: user.id }] } },
      include: { exam: true, options: { orderBy: { position: 'asc' } } } });
    if (!snapshot || user.role !== 'LECTURER') throw new NotFoundException('Không tìm thấy câu trong kỳ thi');
    const exam = snapshot.exam;
    if (exam.status !== 'CLOSED' && (exam.status !== 'PUBLISHED' || !isExpired(exam.closesAt, exam, new Date())))
      throw new BadRequestException('Chỉ phân tích sau khi kỳ thi kết thúc');
    return snapshot;
  }

  @Get('questions/:questionId/insight')
  @Roles('LECTURER')
  async insight(@Param('id') id: string, @Param('questionId') questionId: string, @CurrentUser() user: AuthUser) {
    const q = await this.snapshotForReview(id, questionId, user);
    const prediction = await this.prisma.aiInsight.findUnique({ where: { key: 'difficulty:' + q.originalQuestionId + ':' + q.originalQuestionVersion } });
    const task = await this.prisma.aiInsight.findUnique({ where: { key: 'improve:' + user.id + ':' + questionId } });
    const cutoff = q.exam.publishedAt && q.exam.publishedAt < q.exam.opensAt ? q.exam.publishedAt : q.exam.opensAt;
    const prior = prediction?.status === 'SUCCEEDED' && prediction.completedAt && prediction.completedAt <= cutoff && prediction.provider !== 'mock';
    return { version: q.originalQuestionVersion, difficulty: q.difficultySnapshot, hasSource: Boolean(q.context?.trim()),
      prediction: prior ? prediction.result : null, suggestion: visibleInsight(task),
      options: q.options.map(o => ({ id: o.id, content: o.content, correct: o.isCorrect })), explanation: q.explanation };
  }

  @Post('questions/:questionId/insight')
  @Roles('LECTURER')
  @UseGuards(CsrfGuard)
  async suggest(@Param('id') id: string, @Param('questionId') questionId: string, @CurrentUser() user: AuthUser) {
    const q = await this.snapshotForReview(id, questionId, user);
    const assignment = await this.prisma.lecturerSubject.findUnique({ where: { lecturerId_subjectId: { lecturerId: user.id, subjectId: q.exam.subjectId } } });
    if (!assignment) throw new BadRequestException('Bạn không còn phụ trách môn học này.');
    if (!q.context?.trim()) throw new BadRequestException('Thiếu học liệu nguồn để kiểm chứng đề xuất.');
    const stats = await this.statistics(id, user);
    const row = stats.questionStats.find(item => item.questionId === questionId);
    if (!row || row.encounteredCount < 10) throw new BadRequestException('Cần tối thiểu 10 lượt nhận câu đã nộp.');
    return queueInsight(this.prisma, { kind: 'IMPROVE', key: 'improve:' + user.id + ':' + questionId,
      questionId: q.originalQuestionId, snapshotId: q.id, version: q.originalQuestionVersion, ownerId: user.id,
      input: { question: q.content, options: q.options.map(o => o.content), answer: q.options.findIndex(o => o.isCorrect),
        context: q.context, metrics: { received: row.encounteredCount, answered: row.answeredCount, correct: row.correctCount,
          averageSeconds: row.averageTimeSeconds, discrimination: row.discriminationIndex,
          counts: q.options.map(o => stats.optionCounts[q.id]?.[o.id] ?? 0) } } });
  }

  @Get('statistics')
  async statistics(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    const exam = await this.assertReadAccess(id, user);
    const examQuestions = await this.prisma.examQuestion.findMany({ where: { examId: id }, select: { id: true, content: true, context: true, source: true, difficultySnapshot: true, baseOrder: true, options: { select: { content: true, isCorrect: true } } }, orderBy: { baseOrder: 'asc' } });
    const snapshotQualityFindings = auditSnapshotQuality(examQuestions);
    const pooled = exam.questionsPerAttempt != null && exam.questionsPerAttempt < examQuestions.length;
    const attempts = await this.prisma.attempt.findMany({
      where: { examId: id, status: { in: ['SUBMITTED', 'AUTO_SUBMITTED'] } },
      select: {
        id: true,
        score: true,
        questions: {
          select: {
            timeSpentSeconds: true,
            examQuestion: { select: { id: true, content: true, baseOrder: true } },
            answer: {
              select: {
                selectedExamOptionId: true,
                selectedExamOption: { select: { isCorrect: true } },
              },
            },
          },
        },
      },
    });
    const answers = await this.prisma.attemptAnswer.findMany({
      where: {
        attemptQuestion: {
          attempt: { examId: id, status: { in: ['SUBMITTED', 'AUTO_SUBMITTED'] } },
        },
      },
      select: { selectedExamOptionId: true, attemptQuestion: { select: { examQuestionId: true } } },
    });
    const optionCounts: Record<string, Record<string, number>> = {};
    for (const answer of answers) {
      const questionId = answer.attemptQuestion.examQuestionId;
      optionCounts[questionId] ??= {};
      const optionId = answer.selectedExamOptionId ?? 'unanswered';
      optionCounts[questionId][optionId] = (optionCounts[questionId][optionId] ?? 0) + 1;
    }
    const scores = attempts.flatMap((attempt) =>
      attempt.score === null ? [] : [Number(attempt.score)],
    );
    const scoreDistribution = [
      { label: '0-2', min: 0, max: 2 },
      { label: '2-4', min: 2, max: 4 },
      { label: '4-6', min: 4, max: 6 },
      { label: '6-8', min: 6, max: 8 },
      { label: '8-10', min: 8, max: 10.01 },
    ].map((bucket) => ({
      label: bucket.label,
      count: scores.filter((score) => score >= bucket.min && score < bucket.max).length,
    }));
    const ranked = [...attempts]
      .filter((attempt) => attempt.score !== null)
      .sort((a, b) => Number(b.score) - Number(a.score));
    const questionMap = new Map<
      string,
      {
        questionId: string;
        content: string;
        order: number;
        correct: number;
        answered: number;
        totalTime: number;
        samples: number;
        byAttempt: Map<string, boolean>;
      }
    >();
    for (const question of examQuestions) questionMap.set(question.id, { questionId: question.id, content: question.content, order: question.baseOrder, correct: 0, answered: 0, totalTime: 0, samples: 0, byAttempt: new Map<string, boolean>() });
    for (const attempt of attempts) {
      for (const question of attempt.questions) {
        const key = question.examQuestion.id;
        const row = questionMap.get(key) ?? {
          questionId: key,
          content: question.examQuestion.content,
          order: question.examQuestion.baseOrder,
          correct: 0,
          answered: 0,
          totalTime: 0,
          samples: 0,
          byAttempt: new Map<string, boolean>(),
        };
        const isCorrect = Boolean(question.answer?.selectedExamOption?.isCorrect);
        if (question.answer?.selectedExamOptionId) row.answered++;
        if (isCorrect) row.correct++;
        row.totalTime += question.timeSpentSeconds;
        row.samples++;
        row.byAttempt.set(attempt.id, isCorrect);
        questionMap.set(key, row);
      }
    }
    const questionStats = [...questionMap.values()]
      .sort((a, b) => a.order - b.order)
      .map((row) => {
        const samples = pooled ? row.samples : row.answered;
        const rankedRecipients = pooled ? ranked.filter((attempt) => row.byAttempt.has(attempt.id)) : ranked;
        const groupSize = rankedRecipients.length >= 2 ? Math.max(1, Math.ceil(rankedRecipients.length * 0.27)) : 0;
        const sufficient = samples >= MIN_QUESTION_RESPONSES;
        const topRate = sufficient && groupSize
          ? rankedRecipients.slice(0, groupSize).filter((attempt) => row.byAttempt.get(attempt.id)).length /
            groupSize
          : null;
        const bottomRate = sufficient && groupSize
          ? rankedRecipients.slice(-groupSize).filter((attempt) => row.byAttempt.get(attempt.id)).length /
            groupSize
          : null;
        const discriminationIndex =
          topRate === null || bottomRate === null ? null : topRate - bottomRate;
        const metrics = analyzeQuestionMetrics(samples, row.correct, discriminationIndex);
        return {
          questionId: row.questionId,
          content: user.role === 'TECHNICIAN' ? `Câu ${row.order + 1}` : row.content,
          correctCount: row.correct,
          answeredCount: row.answered,
          sampleCount: samples,
          encounteredCount: row.samples,
          performance: performance(row.samples, row.answered, row.correct),
          correctRate: metrics.correctRate,
          empiricalDifficulty: metrics.empiricalDifficulty,
          averageTimeSeconds: row.samples ? Math.round(row.totalTime / row.samples) : 0,
          discriminationIndex: metrics.discriminationIndex,
          analysisStatus: metrics.analysisStatus,
        };
      });
    return {
      submitted: attempts.length,
      averageScore: scores.length
        ? scores.reduce((sum, value) => sum + value, 0) / scores.length
        : null,
      minScore: scores.length ? Math.min(...scores) : null,
      maxScore: scores.length ? Math.max(...scores) : null,
      optionCounts,
      scoreDistribution,
      questionStats,
      snapshotQuality: { findings: snapshotQualityFindings, affectedQuestionCount: snapshotQualityFindings.length },
    };
  }

  @Get('question-times')
  async questionTimes(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    await this.assertReadAccess(id, user);
    const attempts = await this.prisma.attempt.findMany({
      where: { examId: id },
      select: {
        id: true,
        status: true,
        student: { select: { id: true, displayName: true, email: true } },
        questions: {
          orderBy: { displayOrder: 'asc' },
          select: {
            id: true,
            displayOrder: true,
            timeSpentSeconds: true,
            examQuestion: user.role === 'TECHNICIAN' ? false : { select: { content: true } },
          },
        },
      },
      orderBy: { startedAt: 'asc' },
    });
    return {
      items: attempts.map((attempt) => ({
        id: attempt.id,
        status: attempt.status,
        student: attempt.student,
        questions: attempt.questions.map((question) => ({
          attemptQuestionId: question.id,
          order: question.displayOrder + 1,
          content: user.role === 'TECHNICIAN' ? `Câu ${question.displayOrder + 1}` : question.examQuestion.content,
          timeSpentSeconds: question.timeSpentSeconds,
        })),
      })),
    };
  }

  @Post('publish-results')
  @UseGuards(CsrfGuard)
  async publish(
    @Param('id') id: string,
    @Body() dto: PublishResultsDto,
    @CurrentUser() user: AuthUser,
  ) {
    const exam = await this.exams.owned(id, user.id);
    if (exam.resultsPublishedAt) return exam;
    if (!isExpired(exam.closesAt, exam, new Date()) && exam.status !== 'CLOSED')
      throw new BadRequestException('Chỉ được công bố sau khi kỳ thi đóng');
    if (await this.prisma.attempt.count({ where: { examId: id, status: 'IN_PROGRESS' } })) throw new BadRequestException('Còn bài đang làm; chưa được công bố kết quả');
    // Thông báo "đã có kết quả" ghi cùng giao dịch: lỗi ghi thông báo không để kết quả công bố nửa vời.
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${id}))`;
      const current = await tx.exam.findUniqueOrThrow({ where: { id } });
      if (current.resultsPublishedAt) return current;
      if (!isExpired(current.closesAt, current, new Date()) && current.status !== 'CLOSED') throw new BadRequestException('Chỉ được công bố sau khi kỳ thi đóng');
      if (await tx.attempt.count({ where: { examId: id, status: 'IN_PROGRESS' } })) throw new BadRequestException('Còn bài đang làm; chưa được công bố kết quả');
      const updated = await tx.exam.update({
        where: { id },
        data: { ...dto, resultsPublishedAt: new Date(), status: 'CLOSED' },
      });
      await notifyResultsPublished(tx, updated, user.id);
      return updated;
    });
  }
}

@ApiTags('admin-reports')
@Controller('admin/reports')
@UseGuards(AuthGuard, RolesGuard)
@Roles('TECHNICIAN')
export class AdminReportsController {
  constructor(private readonly prisma: PrismaService) {}

  @Get('exams')
  @ApiOperation({ summary: 'Danh sách kỳ thi và tổng hợp bài nộp cho Admin' })
  @ApiQuery({ name: 'status', required: false, enum: ExamStatus, description: 'Một trạng thái; bỏ trống trả mọi trạng thái, kể cả nháp.' })
  @ApiOkResponse({ description: 'items giữ metadata, _count; thêm submittedCount, scoredCount (bài nộp có điểm), averageScore (number hoặc null).' })
  async exams(
    @Query('subjectId') subjectId?: string,
    @Query('semesterId') semesterId?: string,
    @Query('type') type?: string,
    @Query('creatorId') creatorId?: string,
    @Query('status') status?: string,
    @Query('search') search = '',
  ) {
    if (type && !Object.values(ExamType).includes(type as ExamType)) throw new BadRequestException('Loại kỳ thi không hợp lệ');
    if (status && status !== 'all' && status !== 'reported' && !Object.values(ExamStatus).includes(status as ExamStatus)) throw new BadRequestException('Trạng thái kỳ thi không hợp lệ');
    const all = await this.prisma.exam.findMany({
      where: { ...(subjectId ? { subjectId } : {}), ...(semesterId ? { semesterId } : {}), ...(type ? { type: type as ExamType } : {}), ...(creatorId ? { creatorId } : {}),
        ...(status === 'reported' ? { status: { in: ['PUBLISHED', 'CLOSED'] } } : status && status !== 'all' ? { status: status as ExamStatus } : {}) },
      include: { subject: true, semester: true, creator: { select: { id: true, displayName: true } }, _count: { select: { attempts: true, candidates: true } } },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
    });
    const term = search.trim().toLocaleLowerCase('vi');
    const items = term ? all.filter(({ title }) => title.toLocaleLowerCase('vi').includes(term)) : all;
    const groups = await this.prisma.attempt.groupBy({
      by: ['examId'],
      where: { examId: { in: items.map((exam) => exam.id) }, status: { in: ['SUBMITTED', 'AUTO_SUBMITTED'] } },
      _count: { _all: true, score: true },
      _avg: { score: true },
    });
    const totals = new Map(groups.map((group) => [group.examId, group]));
    return { items: items.map((exam) => {
      const group = totals.get(exam.id);
      return {
        ...exam,
        submittedCount: group?._count._all ?? 0,
        scoredCount: group?._count.score ?? 0,
        averageScore: group?._avg.score == null ? null : Number(group._avg.score),
      };
    }) };
  }

  @Get('exams/export')
  async exportExams(
    @Res({ passthrough: true }) response: Response,
    @Query('subjectId') subjectId?: string,
    @Query('semesterId') semesterId?: string,
    @Query('type') type?: string,
    @Query('creatorId') creatorId?: string,
    @Query('status') status?: string,
    @Query('search') search?: string,
  ) {
    const { items } = await this.exams(subjectId, semesterId, type, creatorId, status, search);
    const labels = { DRAFT: 'Bản nháp', PUBLISHED: 'Đã công bố', CLOSED: 'Đã đóng' };
    const file = await renderTable('xlsx', {
      title: 'Báo cáo kết quả kỳ thi',
      headers: ['Kỳ thi', 'Môn học', 'Học kỳ', 'Người tổ chức', 'Trạng thái', 'Thí sinh', 'Bài đã nộp', 'Bài có điểm', 'Điểm trung bình'],
      rows: items.map((exam) => [
        exam.title, exam.subject?.name, exam.semester?.name, exam.creator.displayName, labels[exam.status],
        exam._count.candidates, exam.submittedCount, exam.scoredCount, exam.averageScore,
      ]),
    });
    response.set(downloadHeaders(file, 'bao-cao-ket-qua'));
    return new StreamableFile(file.buffer);
  }
}

@ApiTags('results')
@Controller('attempts/:id/result')
@UseGuards(AuthGuard, RolesGuard)
@Roles('STUDENT')
export class ResultsController {
  constructor(private readonly prisma: PrismaService) {}
  @Get()
  async result(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    const attempt = await this.prisma.attempt.findFirst({
      where: { id, studentId: user.id },
      include: {
        exam: true,
        questions: {
          orderBy: { displayOrder: 'asc' },
          include: {
            examQuestion: { include: { options: true } }, answer: true,
            optionOrders: { orderBy: { displayOrder: 'asc' }, include: { examOption: true } },
          },
        },
      },
    });
    if (!attempt) throw new NotFoundException('Không tìm thấy bài làm');
    const base: Record<string, unknown> = {
      status: attempt.status,
      submitted_at: attempt.submittedAt,
      published: Boolean(attempt.exam.resultsPublishedAt),
      permissions: {
        score: Boolean(attempt.exam.resultsPublishedAt && attempt.exam.showScore),
        answers: Boolean(attempt.exam.resultsPublishedAt && attempt.exam.showAnswers),
        explanations: Boolean(attempt.exam.resultsPublishedAt && attempt.exam.showExplanations),
      },
    };
    if (!attempt.exam.resultsPublishedAt) return base;
    if (attempt.exam.showScore) base.score = attempt.score;
    if (attempt.exam.showAnswers || attempt.exam.showExplanations) {
      base.questions = attempt.questions.map((item) => {
        const result: Record<string, unknown> = {
          attempt_question_id: item.id,
          content: item.examQuestion.content,
          selected_option_id: item.answer?.selectedExamOptionId ?? null,
        };
        if (attempt.exam.showAnswers) {
          result.content_html = item.examQuestion.contentHtml;
          result.options = item.optionOrders.map(({ examOption, displayOrder }) => ({
            id: examOption.id, content: examOption.content,
            content_html: examOption.contentHtml, display_order: displayOrder,
          }));
          result.correct_option_id = item.examQuestion.options.find(
            (option) => option.isCorrect,
          )?.id;
          result.is_correct =
            item.examQuestion.options.find(
              (option) => option.id === item.answer?.selectedExamOptionId,
            )?.isCorrect ?? false;
        }
        if (attempt.exam.showExplanations) result.explanation = item.examQuestion.explanation;
        return result;
      });
    }
    return base;
  }
}
