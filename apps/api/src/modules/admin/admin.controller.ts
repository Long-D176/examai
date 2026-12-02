import { isExpired, openExamWhere } from '@examai/contracts/exam-freeze';
import { BadRequestException, Controller, Get, NotFoundException, Param, ParseUUIDPipe, Query, UseGuards } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ApiTags } from '@nestjs/swagger';
import { PrismaService } from '../../prisma/prisma.service';
import { Roles } from '../../shared/auth.decorators';
import { AuthGuard } from '../../shared/auth.guard';
import { RolesGuard } from '../../shared/roles.guard';
import { overdueAttemptWhere } from '@examai/contracts/exam-freeze';
import { loginFailuresLastFiveMinutes } from '../../shared/login-metrics';

type MonitoredAttempt = { studentId: string; attemptNumber: number; status: string; deadlineAt: Date };

/** Đếm theo lượt mới nhất của mỗi thí sinh; không trả nội dung bài làm. */
function monitoringCounts(eligible: number, attempts: MonitoredAttempt[], now: Date, exam: { frozenAt?: Date | null }) {
  const latest = new Map<string, MonitoredAttempt>();
  for (const attempt of attempts) if (!latest.has(attempt.studentId) || latest.get(attempt.studentId)!.attemptNumber < attempt.attemptNumber) latest.set(attempt.studentId, attempt);
  const states = [...latest.values()];
  return {
    eligible,
    notStarted: Math.max(0, eligible - states.length),
    inProgress: states.filter((attempt) => attempt.status === 'IN_PROGRESS').length,
    submitted: states.filter((attempt) => attempt.status !== 'IN_PROGRESS').length,
    overdue: states.filter((attempt) => attempt.status === 'IN_PROGRESS' && isExpired(attempt.deadlineAt, exam, now)).length,
  };
}

@ApiTags('admin')
@Controller('admin')
@UseGuards(AuthGuard, RolesGuard)
@Roles('TECHNICIAN')
export class AdminController {
  constructor(private readonly prisma: PrismaService) {}

  @Get('operational-metrics')
  async operationalMetrics() {
    const [overdueAttempts, failedAiJobs] = await Promise.all([
      this.prisma.attempt.count({ where: overdueAttemptWhere(new Date()) }),
      this.prisma.aiGenerationJob.count({ where: { status: 'FAILED', createdAt: { gte: new Date(Date.now() - 86400000) } } }),
    ]);
    return { overdueAttempts, failedAiJobsLast24Hours: failedAiJobs, loginFailuresLastFiveMinutes: loginFailuresLastFiveMinutes(), loginCounterScope: 'PROCESS_SINCE_RESTART' };
  }

  /** Danh sách quản lý kỳ thi của Admin, phân trang và lọc phía server. */
  @Get('exam-management')
  async examManagement(
    @Query('search') search = '',
    @Query('status') status = '',
    @Query('page') pageValue = '1',
    @Query('pageSize') pageSizeValue = '10',
  ) {
    if (status && !['DRAFT', 'PUBLISHED', 'PAUSED', 'FROZEN', 'CLOSED'].includes(status)) throw new BadRequestException('Trạng thái không hợp lệ');
    const now = new Date();
    const page = Math.max(1, Number.parseInt(pageValue, 10) || 1);
    const pageSize = Math.min(100, Math.max(1, Number.parseInt(pageSizeValue, 10) || 10));
    // Trạng thái hiển thị: kỳ đã công bố nhưng quá giờ đóng được coi là "Đã đóng".
    const statusWhere: Prisma.ExamWhereInput =
      status === 'FROZEN' ? { status: 'PUBLISHED', frozenAt: { not: null } } : status === 'DRAFT' ? { status: 'DRAFT' }
        : status === 'CLOSED' ? { OR: [{ status: 'CLOSED' }, { status: 'PUBLISHED', frozenAt: null, closesAt: { lte: now } }] }
          : status === 'PAUSED' ? { status: 'PUBLISHED', frozenAt: null, ...openExamWhere(now), admissionPaused: true }
            : status === 'PUBLISHED' ? { status: 'PUBLISHED', frozenAt: null, ...openExamWhere(now), admissionPaused: false }
              : {};
    const term = search.trim();
    const where: Prisma.ExamWhereInput = {
      AND: [
        statusWhere,
        term ? { OR: [{ title: { contains: term, mode: 'insensitive' } }, { creator: { displayName: { contains: term, mode: 'insensitive' } } }, { author: { displayName: { contains: term, mode: 'insensitive' } } }] } : {},
      ],
    };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.exam.findMany({
        where,
        select: { id: true, title: true, status: true, type: true, mode: true, opensAt: true, closesAt: true, admissionPaused: true, frozenAt: true, creator: { select: { displayName: true } }, author: { select: { displayName: true } }, _count: { select: { attempts: true, selections: true } } },
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.exam.count({ where }),
    ]);
    return { items, pagination: { page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) } };
  }

  @Get('dashboard')
  async dashboard() {
    const now = new Date();
    const localDate = new Date(now.getTime() + 7 * 3600000).toISOString().slice(0, 10);
    const sevenDaysAgo = new Date(new Date(`${localDate}T00:00:00+07:00`).getTime() - 6 * 86400000);
    const upcomingLimit = new Date(now.getTime() + 24 * 60 * 60 * 1000);
    const [classes, liveExams, pausedExams, alerts, roleGroups, sessions, attempts, exams] =
      await Promise.all([
        this.prisma.courseSection.count(),
        this.prisma.exam.count({
          where: { status: 'PUBLISHED', admissionPaused: false, opensAt: { lte: now }, ...openExamWhere(now) },
        }),
        this.prisma.exam.count({
          where: { status: 'PUBLISHED', admissionPaused: true, opensAt: { lte: now }, ...openExamWhere(now) },
        }),
        // Chỉ đếm lỗi trong cùng cửa sổ 7 ngày để chỉ số phản ánh tình trạng hiện tại.
        Promise.all([
          this.prisma.aiGenerationJob.count({ where: { status: 'FAILED', updatedAt: { gte: sevenDaysAgo } } }),
          this.prisma.knowledgeDocument.count({ where: { status: 'FAILED', createdAt: { gte: sevenDaysAgo } } }),
        ]).then(([jobs, documents]) => jobs + documents),
        this.prisma.user.groupBy({
          where: { status: 'ACTIVE', role: { not: 'OWNER' } },
          by: ['role'],
          _count: { _all: true },
        }),
        this.prisma.session.findMany({
          where: { createdAt: { gte: sevenDaysAgo, lte: now } },
          select: { createdAt: true },
        }),
        this.prisma.attempt.findMany({
          where: { startedAt: { gte: sevenDaysAgo, lte: now } },
          select: { startedAt: true },
        }),
        this.prisma.exam.findMany({
          where: { status: 'PUBLISHED', ...openExamWhere(now), opensAt: { lte: upcomingLimit } },
          select: {
            id: true,
            title: true,
            opensAt: true,
            closesAt: true,
            mode: true,
            admissionPaused: true, frozenAt: true,
            subject: { select: { code: true, name: true } },
            creator: { select: { displayName: true } },
            scopes: { select: { section: { select: { id: true, name: true } } } },
            _count: { select: { attempts: true, candidates: true } },
          },
          orderBy: { opensAt: 'asc' },
          take: 5,
        }),
      ]);
    const activity = Array.from({ length: 7 }, (_, index) => {
      const date = new Date(sevenDaysAgo);
      date.setDate(date.getDate() + index);
      const dateKey = (value: Date) =>
        new Date(value.getTime() + 7 * 3600000).toISOString().slice(0, 10);
      const key = dateKey(date);
      return {
        date: key,
        logins: sessions.filter((item) => dateKey(item.createdAt) === key).length,
        attempts: attempts.filter((item) => dateKey(item.startedAt) === key).length,
      };
    });
    return {
      scope: { from: sevenDaysAgo, to: now },
      totals: { activeUsers: roleGroups.reduce((sum, item) => sum + item._count._all, 0), classes, liveExams, pausedExams, alerts },
      roles: roleGroups.map((item) => ({ role: item.role, count: item._count._all })),
      activity,
      exams: exams.map((exam) => ({ ...exam, assignments: exam.scopes.map((scope) => ({ class: scope.section })) })),
    };
  }

  @Get('live-exams')
  async liveExams() {
    const now = new Date();
    return {
      generatedAt: now,
      items: await this.prisma.exam.findMany({
        where: { status: 'PUBLISHED', opensAt: { lte: now }, ...openExamWhere(now) },
        select: {
          id: true,
          title: true,
          opensAt: true,
          closesAt: true,
          mode: true,
          status: true,
          admissionPaused: true, frozenAt: true,
          durationSeconds: true,
          subject: { select: { code: true, name: true } },
          creator: { select: { displayName: true } },
          scopes: {
            select: {
              section: { select: { id: true, name: true, _count: { select: { enrollments: { where: { status: 'ENROLLED' } } } } } },
            },
          },
          _count: { select: { candidates: { where: { status: 'ELIGIBLE' } } } },
          attempts: { select: { studentId: true, attemptNumber: true, status: true, deadlineAt: true } },
        },
        orderBy: { closesAt: 'asc' },
      }).then((items) => items.map(({ attempts, ...exam }) => ({
        ...exam,
        assignments: exam.scopes.map((scope) => ({ class: { ...scope.section, _count: { members: scope.section._count.enrollments } } })),
        monitoring: monitoringCounts(exam._count.candidates, attempts, now, exam),
      }))),
    };
  }

  @Get('exams/:id/monitoring')
  async examMonitoring(@Param('id', ParseUUIDPipe) id: string) {
    const now = new Date();
    const exam = await this.prisma.exam.findUnique({
      where: { id },
      select: { id: true, frozenAt: true, _count: { select: { candidates: { where: { status: 'ELIGIBLE' } } } }, attempts: { select: { studentId: true, attemptNumber: true, status: true, deadlineAt: true } } },
    });
    if (!exam) throw new NotFoundException('Không tìm thấy kỳ thi');
    return { generatedAt: now, monitoring: monitoringCounts(exam._count.candidates, exam.attempts, now, exam) };
  }
}
