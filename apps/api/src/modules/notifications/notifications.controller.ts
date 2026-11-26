import { BadRequestException, Controller, Get, NotFoundException, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { CurrentUser, Roles } from '../../shared/auth.decorators';
import { AuthGuard } from '../../shared/auth.guard';
import type { AuthUser } from '../../shared/auth.types';
import { CsrfGuard } from '../../shared/csrf.guard';
import { RolesGuard } from '../../shared/roles.guard';
import { writeNotices } from './notices';

const publicFields = { id: true, type: true, title: true, body: true, link: true, readAt: true, createdAt: true } as const;
@ApiTags('notifications')
@Controller('notifications')
@UseGuards(AuthGuard, RolesGuard)
@Roles('STUDENT', 'LECTURER')
export class NotificationsController {
  constructor(private readonly prisma: PrismaService) {}

  private async remind(tx: Prisma.TransactionClient, user: AuthUser) {
    if (user.role !== 'STUDENT') return;
    const now = new Date();
    const exams = await tx.exam.findMany({ where: { status: 'PUBLISHED', admissionPaused: false, frozenAt: null, opensAt: { gt: now, lte: new Date(now.getTime() + 30 * 60_000) }, candidates: { some: { studentId: user.id, status: 'ELIGIBLE' } }, attempts: { none: { studentId: user.id } } }, select: { id: true, title: true } });
    await writeNotices(tx, exams.map(exam => ({ userId: user.id, type: 'EXAM_REMINDER', title: 'Kỳ thi sắp bắt đầu', body: `${exam.title.replace(/<[^>]*>/g, '').slice(0, 160)} sẽ mở trong vòng 30 phút tới.`, link: `/student/exams/${exam.id}`, examId: exam.id, dedupeKey: `reminder:${exam.id}` })));
  }

  @Get()
  @ApiOperation({ summary: 'Thông báo của phiên hiện tại; thứ tự createdAt/id giảm dần' })
  @ApiQuery({ name: 'cursor', required: false })
  @ApiQuery({ name: 'limit', required: false, type: Number, description: '1–50, mặc định 20' })
  @ApiQuery({ name: 'unread', required: false, enum: ['1'] })
  @ApiOkResponse({ schema: { type: 'object', required: ['items', 'nextCursor', 'unreadCount'], properties: { items: { type: 'array', items: { type: 'object', properties: { id: { type: 'string', format: 'uuid' }, type: { type: 'string' }, title: { type: 'string' }, body: { type: 'string' }, link: { type: 'string', nullable: true }, readAt: { type: 'string', format: 'date-time', nullable: true }, createdAt: { type: 'string', format: 'date-time' } } } }, nextCursor: { type: 'string', nullable: true }, unreadCount: { type: 'integer' } } } })
  async list(@CurrentUser() user: AuthUser, @Query('cursor') cursor?: string, @Query('limit') rawLimit?: string, @Query('unread') unread?: string) {
    const limit = rawLimit === undefined ? 20 : Number(rawLimit);
    if (!Number.isInteger(limit) || limit < 1 || limit > 50 || (unread !== undefined && unread !== '1')) throw new BadRequestException('Bộ lọc thông báo không hợp lệ');
    if (cursor && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(cursor)) throw new BadRequestException('Con trỏ không hợp lệ');
    return this.prisma.$transaction(async tx => {
      const anchor = cursor ? await tx.notification.findFirst({ where: { id: cursor, userId: user.id }, select: { id: true, createdAt: true } }) : null;
      if (cursor && !anchor) throw new NotFoundException('Không tìm thấy thông báo');
      await this.remind(tx, user);
      const items = await tx.notification.findMany({ where: { userId: user.id, ...(unread ? { readAt: null } : {}), ...(anchor ? { OR: [{ createdAt: { lt: anchor.createdAt } }, { createdAt: anchor.createdAt, id: { lt: anchor.id } }] } : {}) }, select: publicFields, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: limit + 1 });
      const hasMore = items.length > limit;
      if (hasMore) items.pop();
      const unreadCount = await tx.notification.count({ where: { userId: user.id, readAt: null } });
      return { items, nextCursor: hasMore ? items.at(-1)!.id : null, unreadCount };
    });
  }

  @Get('unread-count')
  @ApiOperation({ summary: 'Số thông báo chưa đọc; tạo nhắc giờ thi đủ điều kiện' })
  @ApiOkResponse({ schema: { type: 'object', properties: { count: { type: 'integer' } } } })
  count(@CurrentUser() user: AuthUser) {
    return this.prisma.$transaction(async tx => {
      await this.remind(tx, user);
      return { count: await tx.notification.count({ where: { userId: user.id, readAt: null } }) };
    });
  }

  @Post('read-all') @UseGuards(CsrfGuard)
  async readAll(@CurrentUser() user: AuthUser) {
    await this.prisma.notification.updateMany({ where: { userId: user.id, readAt: null }, data: { readAt: new Date() } });
    return { success: true };
  }

  @Post(':id/read') @UseGuards(CsrfGuard)
  async read(@Param('id', new ParseUUIDPipe()) id: string, @CurrentUser() user: AuthUser) {
    const item = await this.prisma.notification.findFirst({ where: { id, userId: user.id }, select: { id: true } });
    if (!item) throw new NotFoundException('Không tìm thấy thông báo');
    await this.prisma.notification.updateMany({ where: { id, userId: user.id, readAt: null }, data: { readAt: new Date() } });
    return { success: true };
  }
}
