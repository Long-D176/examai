import { Controller, Get, NotFoundException, Param, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { PrismaService } from '../../prisma/prisma.service';
import { CurrentUser, Roles } from '../../shared/auth.decorators';
import { AuthGuard } from '../../shared/auth.guard';
import type { AuthUser } from '../../shared/auth.types';
import { RolesGuard } from '../../shared/roles.guard';

@ApiTags('student-exams')
@Controller('my/exams')
@UseGuards(AuthGuard, RolesGuard)
@Roles('STUDENT')
export class StudentExamsController {
  constructor(private readonly prisma: PrismaService) {}
  @Get()
  async list(@CurrentUser() user: AuthUser) {
    const items = await this.prisma.exam.findMany({
      where: {
        OR: [
          { status: { in: ['PUBLISHED', 'CLOSED'] }, candidates: { some: { studentId: user.id } } },
          { attempts: { some: { studentId: user.id } } },
        ],
      },
      select: {
        id: true,
        title: true,
        opensAt: true,
        closesAt: true,
        durationSeconds: true,
        mode: true,
        type: true,
        maxAttempts: true,
        status: true,
        resultsPublishedAt: true,
        admissionPaused: true, frozenAt: true,
        candidates: { where: { studentId: user.id }, select: { status: true } },
        subject: { select: { name: true } },
        semester: { select: { id: true, code: true, name: true } },
        attempts: {
          where: { studentId: user.id },
          select: { id: true, status: true, deadlineAt: true, submittedAt: true, attemptNumber: true },
          orderBy: { attemptNumber: 'desc' },
        },
      },
      orderBy: { opensAt: 'desc' },
    });
    return { items, server_time: new Date().toISOString() };
  }
  @Get(':id')
  async get(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    const exam = await this.prisma.exam.findFirst({
      where: {
        id,
        OR: [
          { status: { in: ['PUBLISHED', 'CLOSED'] }, candidates: { some: { studentId: user.id } } },
          { attempts: { some: { studentId: user.id } } },
        ],
      },
      select: {
        id: true,
        title: true,
        opensAt: true,
        closesAt: true,
        durationSeconds: true,
        mode: true,
        type: true,
        maxAttempts: true,
        status: true,
        resultsPublishedAt: true,
        admissionPaused: true, frozenAt: true,
        candidates: { where: { studentId: user.id }, select: { status: true } },
        attempts: { where: { studentId: user.id }, select: { id: true, status: true, deadlineAt: true, submittedAt: true, attemptNumber: true }, orderBy: { attemptNumber: 'desc' } },
        shuffleQuestions: true,
        shuffleOptions: true,
        // Quy chế giám sát hiển thị trước khi thi (không có dải IP để không lộ cấu hình mạng).
        proctoringLevel: true, requireFullscreen: true, blockCopyPaste: true, maxTabSwitches: true, autoSubmitOnLimit: true, singleDevice: true,
        subject: { select: { name: true } },
        semester: { select: { id: true, code: true, name: true } },
      },
    });
    if (!exam) throw new NotFoundException('Không tìm thấy kỳ thi');
    return exam;
  }
}
