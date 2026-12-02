import { BadRequestException, Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { Roles } from '../../shared/auth.decorators';
import { AuthGuard } from '../../shared/auth.guard';
import { RolesGuard } from '../../shared/roles.guard';

/** Ngày dạng YYYY-MM-DD theo giờ Việt Nam; `endOfDay` lấy mốc đầu ngày kế tiếp. */
function vnDate(value: string, endOfDay: boolean) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new BadRequestException('Ngày lọc không hợp lệ');
  const date = new Date(`${value}T00:00:00+07:00`);
  if (Number.isNaN(date.getTime())) throw new BadRequestException('Ngày lọc không hợp lệ');
  return endOfDay ? new Date(date.getTime() + 86400000) : date;
}

@ApiTags('audit')
@Controller('audit')
@UseGuards(AuthGuard, RolesGuard)
@Roles('TECHNICIAN')
export class AuditController {
  constructor(private readonly prisma: PrismaService) {}
  @Get()
  async list(
    @Query('search') search = '',
    @Query('action') action = '',
    @Query('from') from = '',
    @Query('to') to = '',
    @Query('page') pageValue = '1',
    @Query('pageSize') pageSizeValue = '50',
    @Query('selfApproval') selfApproval = '',
  ) {
    const page = Math.max(1, Number.parseInt(pageValue, 10) || 1);
    const pageSize = Math.min(200, Math.max(1, Number.parseInt(pageSizeValue, 10) || 50));
    const term = search.trim();
    const createdAt = {
      ...(from ? { gte: vnDate(from, false) } : {}),
      ...(to ? { lt: vnDate(to, true) } : {}),
    };
    if (createdAt.gte && createdAt.lt && createdAt.gte >= createdAt.lt)
      throw new BadRequestException('Từ ngày phải trước hoặc bằng Đến ngày');
    // Tên đối tượng chỉ có với kỳ thi: tìm id kỳ thi theo tiêu đề rồi khớp entityId.
    const matchedExamIds = term
      ? (await this.prisma.exam.findMany({ where: { title: { contains: term, mode: 'insensitive' } }, select: { id: true }, take: 200 })).map((exam) => exam.id)
      : [];
    const owners = await this.prisma.user.findMany({ where: { role: 'OWNER' }, select: { id: true } });
    const visibility: Prisma.AuditLogWhereInput = {
      AND: [
        { OR: [{ actorId: null }, { actor: { role: { not: 'OWNER' } } }] },
        { OR: [{ entityId: null }, { entityId: { notIn: owners.map((owner) => owner.id) } }] },
      ],
    };
    const where: Prisma.AuditLogWhereInput = {
      ...visibility,
      ...(selfApproval === 'true' || selfApproval === 'false' ? { diff: { path: ['metadata', 'selfApproval'], equals: selfApproval === 'true' } } : {}),
      ...(action ? { action } : {}),
      ...(from || to ? { createdAt } : {}),
      ...(term
        ? {
            OR: [
              { action: { contains: term, mode: 'insensitive' } },
              { entityType: { contains: term, mode: 'insensitive' } },
              { entityId: { contains: term, mode: 'insensitive' } },
              { requestId: { contains: term, mode: 'insensitive' } },
              { actor: { displayName: { contains: term, mode: 'insensitive' } } },
              { actor: { email: { contains: term, mode: 'insensitive' } } },
              ...(matchedExamIds.length ? [{ entityId: { in: matchedExamIds } }] : []),
            ],
          }
        : {}),
    };
    const [logs, total, actionGroups] = await this.prisma.$transaction([
      this.prisma.auditLog.findMany({
        where,
        select: { id: true, action: true, entityType: true, entityId: true, requestId: true, createdAt: true, diff: true, actor: { select: { displayName: true, email: true } } },
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.auditLog.count({ where }),
      this.prisma.auditLog.groupBy({ where: visibility, by: ['action'], orderBy: { action: 'asc' } }),
    ]);
    const ids = logs.filter((log) => log.entityType === 'Kỳ thi' && log.entityId).map((log) => log.entityId!);
    const exams = ids.length ? await this.prisma.exam.findMany({ where: { id: { in: ids } }, select: { id: true, title: true } }) : [];
    const titles = new Map(exams.map((exam) => [exam.id, exam.title]));
    return {
      items: logs.map((log) => ({ ...log, selfApproval: (log.diff as { metadata?: { selfApproval?: boolean } } | null)?.metadata?.selfApproval ?? null, entityName: log.entityType === 'Kỳ thi' ? titles.get(log.entityId ?? '') ?? null : null })),
      actions: actionGroups.map((group) => group.action),
      pagination: { page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) },
    };
  }
}
