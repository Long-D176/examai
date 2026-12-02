import { recordAudit } from '../../shared/audit-log';
import { notifyQuestionsReviewed, notifyReviewRequested } from '../notifications/notices';
import { SimilarQuestionsDto } from '../questions/similarity.dto';
import {
  Body,
  BadRequestException,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiTags, ApiOkResponse, ApiOperation, ApiQuery } from '@nestjs/swagger';
import { Difficulty, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { CurrentUser, Roles } from '../../shared/auth.decorators';
import { AuthGuard } from '../../shared/auth.guard';
import type { AuthUser } from '../../shared/auth.types';
import { CsrfGuard } from '../../shared/csrf.guard';
import { RolesGuard } from '../../shared/roles.guard';
import { ApproveQuestionDto, BulkApproveDto, CreateQuestionDto, RejectQuestionDto, UpdateQuestionDto } from './dto';
import { QUESTION_CHANGED_MESSAGE, QuestionsService } from './questions.service';
import { QUALITY_CODES, matchesQualityFilter, assessQuestionQuality } from './question-quality';

@ApiTags('questions')
@Controller('questions')
@UseGuards(AuthGuard, RolesGuard)
@Roles('LECTURER')
export class QuestionsController {
  constructor(
    private readonly questions: QuestionsService,
    private readonly prisma: PrismaService,
  ) {}

  @Get()
  @ApiQuery({ name: 'author', required: false, schema: { type: 'string', maxLength: 100 }, description: 'Tìm họ tên hoặc email người tạo câu hỏi, không phân biệt hoa thường' })
  @Roles('TECHNICIAN', 'LECTURER')
  async list(
    @CurrentUser() user: AuthUser,
    @Query('status') status?: 'DRAFT' | 'PENDING' | 'APPROVED' | 'ARCHIVED',
    @Query('examId') examId?: string,
    @Query('page') pageQuery?: string,
    @Query('limit') limitQuery?: string,
    @Query('search') search?: string,
    @Query('subjectId') subjectId?: string,
    @Query('difficulty') difficulty?: string,
    @Query('sort') sort?: string,
    @Query('quality') quality?: string,
    @Query('author') author?: string,
  ) {
    const exam = user.role === 'TECHNICIAN' && examId
      ? await this.prisma.exam.findFirst({ where: { id: examId, creatorId: user.id, type: 'CENTRALIZED' } })
      : null;
    if (user.role === 'TECHNICIAN' && !exam) throw new ForbiddenException('Chọn kỳ thi tập trung do bạn tổ chức để xem câu hỏi');
    const page = pageQuery === undefined ? 1 : Number(pageQuery);
    const limit = limitQuery === undefined ? 100 : Number(limitQuery);
    if (!Number.isInteger(page) || page < 1) throw new BadRequestException('page phải là số nguyên từ 1 trở lên');
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new BadRequestException('limit phải là số nguyên từ 1 đến 100');
    if (status && !['DRAFT', 'PENDING', 'APPROVED', 'ARCHIVED'].includes(status)) throw new BadRequestException('Trạng thái câu hỏi không hợp lệ');
    if (user.role === 'TECHNICIAN' && status && status !== 'APPROVED') throw new BadRequestException('Chỉ hiển thị câu đã duyệt trong đề tập trung');
    if (sort && !['recent', 'oldest', 'subject'].includes(sort)) throw new BadRequestException('Thứ tự sắp xếp không hợp lệ');
    if (quality && !['issues', 'errors', ...QUALITY_CODES].includes(quality as never)) throw new BadRequestException('Bộ lọc chất lượng không hợp lệ');
    if (search && search.length > 200) throw new BadRequestException('Từ khóa tìm kiếm tối đa 200 ký tự');
    if (difficulty && !Object.values(Difficulty).includes(difficulty as Difficulty)) throw new ConflictException('Độ khó không hợp lệ');
    if (author !== undefined && (typeof author !== 'string' || author.length > 100)) throw new BadRequestException('Tên giảng viên phải là chuỗi tối đa 100 ký tự');
    const assignedSubjects = { lecturerAssignments: { some: { lecturerId: user.id } } };
    const where: Prisma.QuestionWhereInput = user.role === 'TECHNICIAN'
      ? { status: 'APPROVED', subjectId: exam!.subjectId, ...(difficulty ? { difficulty: difficulty as Difficulty } : {}), ...(search?.trim() ? { content: { contains: search.trim(), mode: 'insensitive' } } : {}) }
      : {
                subject: assignedSubjects,
                OR: [
                  { ownerId: user.id },
                  { status: 'APPROVED' },
                  ...(user.canReviewQuestions ? [{ status: 'PENDING' as const }] : []),
                ],
                ...(status ? { status } : {}),
                ...(subjectId ? { subjectId } : {}),
                ...(difficulty ? { difficulty: difficulty as Difficulty } : {}),
                ...(search?.trim() ? { content: { contains: search.trim(), mode: 'insensitive' } } : {}),
              };
    if (author?.trim()) {
      where.owner = { OR: [
        { displayName: { contains: author.trim(), mode: 'insensitive' } },
        { email: { contains: author.trim(), mode: 'insensitive' } },
      ] };
    }
    const summaryScope: Prisma.QuestionWhereInput = user.role === 'TECHNICIAN' ? where : {
      subject: assignedSubjects,
      OR: [{ ownerId: user.id }, { status: 'APPROVED' }, ...(user.canReviewQuestions ? [{ status: 'PENDING' as const }] : [])],
    };
    const orderBy: Prisma.QuestionOrderByWithRelationInput[] = sort === 'subject' ? [{ subject: { name: 'asc' } }, { updatedAt: 'desc' }, { id: 'desc' }] : [{ updatedAt: sort === 'oldest' ? 'asc' : 'desc' }, { id: 'desc' }];
    // Chất lượng được tính khi đọc (không lưu cột), nên lọc theo chất lượng phải duyệt toàn phạm vi rồi mới phân trang.
    let qualityIds: string[] | null = null;
    let qualityCounts: Record<string, number> | undefined;
    if (quality) {
      const candidates = await this.prisma.question.findMany({ where, orderBy, select: { id: true, content: true, context: true, source: true, difficulty: true, aiAudit: true, options: { select: { content: true, isCorrect: true }, orderBy: { position: 'asc' } } } });
      qualityCounts = {};
      qualityIds = [];
      for (const candidate of candidates) {
        const issues = assessQuestionQuality(candidate);
        for (const code of new Set(issues.map((issue) => issue.code))) qualityCounts[code] = (qualityCounts[code] ?? 0) + 1;
        if (matchesQualityFilter(issues, quality)) qualityIds.push(candidate.id);
      }
    }
    const [subjects, scopedTotal, draftCount, pendingCount, approvedCount, archivedCount] = await this.prisma.$transaction([
      this.prisma.subject.findMany({
        where: exam ? { id: exam.subjectId } : assignedSubjects,
        select: { id: true, name: true, code: true }, orderBy: { code: 'asc' },
      }),
      this.prisma.question.count({ where }),
      ...(['DRAFT', 'PENDING', 'APPROVED', 'ARCHIVED'] as const).map((value) => this.prisma.question.count({ where: { AND: [summaryScope, { status: value }] } })) as [Prisma.PrismaPromise<number>, Prisma.PrismaPromise<number>, Prisma.PrismaPromise<number>, Prisma.PrismaPromise<number>],
    ]);
    const total = qualityIds ? qualityIds.length : scopedTotal;
    const pageCount = Math.ceil(total / limit);
    const currentPage = Math.min(page, Math.max(1, pageCount));
    const include = { options: { orderBy: { position: 'asc' as const } }, owner: { select: { id: true, displayName: true } } };
    const pageIds = qualityIds?.slice((currentPage - 1) * limit, currentPage * limit);
    const items = pageIds
      ? (await this.prisma.question.findMany({ where: { id: { in: pageIds } }, include })).sort((a, b) => pageIds.indexOf(a.id) - pageIds.indexOf(b.id))
      : await this.prisma.question.findMany({ where, include, orderBy, skip: (currentPage - 1) * limit, take: limit });
    return { subjects, items: items.map((item) => ({ ...item, qualityIssues: assessQuestionQuality(item) })), ...(qualityCounts ? { qualityCounts } : {}), summary: { total: draftCount + pendingCount + approvedCount + archivedCount, byStatus: { DRAFT: draftCount, PENDING: pendingCount, APPROVED: approvedCount, ARCHIVED: archivedCount } }, pagination: { page: currentPage, limit, total, pageCount } };
  }

  @Get(':id')
  get(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.questions.ownedForManagement(id, user.id);
  }

  @Get(':id/similar')
  @ApiOperation({ summary: 'Gợi ý câu tương tự trong môn được phân công' })
  @ApiOkResponse({ type: SimilarQuestionsDto })
  similar(@Param('id') id: string, @CurrentUser() user: AuthUser) { return this.questions.similarQuestion(id, user); }

  @Post()
  @UseGuards(CsrfGuard)
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateQuestionDto) {
    return this.questions.create(user.id, dto);
  }

  @Patch(':id')
  @UseGuards(CsrfGuard)
  update(@Param('id') id: string, @CurrentUser() user: AuthUser, @Body() dto: UpdateQuestionDto) {
    return this.questions.update(id, user.id, dto);
  }

  @Post(':id/submit-review')
  @UseGuards(CsrfGuard)
  async submitReview(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    await this.questions.ownedForManagement(id, user.id);
    return this.prisma.$transaction(async tx => {
      await this.questions.lockRows(tx, [id]);
      const question = await tx.question.findUniqueOrThrow({ where: { id } });
      if (question.status !== 'DRAFT') throw new ConflictException('Chỉ câu nháp mới gửi duyệt được');
      const updated = await tx.question.update({ where: { id }, data: { status: 'PENDING', reviewComment: null } });
      await notifyReviewRequested(tx, updated.subjectId, 1, user.id);
      return updated;
    });
  }

  @Post(':id/approve')
  @UseGuards(CsrfGuard)
  approve(@Param('id') id: string, @CurrentUser() user: AuthUser, @Body() dto?: ApproveQuestionDto) {
    return this.questions.approve(id, user, dto?.version);
  }

  @Post('bulk-approve')
  @UseGuards(CsrfGuard)
  async bulkApprove(@CurrentUser() user: AuthUser, @Body() dto: BulkApproveDto) {
    if (!user.canReviewQuestions)
      throw new ForbiddenException('Bạn chưa được phân quyền duyệt câu hỏi');
    // Khóa dòng rồi mới đọc, kiểm tra và duyệt trong cùng giao dịch: câu bị sửa xen giữa không thể được duyệt.
    return this.prisma.$transaction(async (tx) => {
    await this.questions.lockRows(tx, dto.ids);
    const questions = await tx.question.findMany({
      where: {
        id: { in: dto.ids },
        status: 'PENDING',
        subject: { lecturerAssignments: { some: { lecturerId: user.id } } },
      },
      include: { options: true },
    });
    const validationErrors: Record<string, string> = {};
    const valid = questions.filter((question) => {
      const seenVersion = dto.versions?.[question.id];
      if (seenVersion !== undefined && seenVersion !== question.version) {
        validationErrors[question.id] = QUESTION_CHANGED_MESSAGE;
        return false;
      }
      try {
        this.questions.validateForApproval(question);
        const warnings = assessQuestionQuality(question).filter((issue) => issue.severity === 'WARNING');
        if (warnings.length) {
          validationErrors[question.id] = `Cần duyệt thủ công: ${warnings.map((issue) => issue.message).join('; ')}`;
          return false;
        }
        return true;
      } catch (error) {
        validationErrors[question.id] = error instanceof Error ? error.message : 'Câu hỏi chưa đạt yêu cầu duyệt';
        return false;
      }
    });
    let approvedCount = 0;
    const reviewedAt = new Date();
    if (valid.length)
      approvedCount = (await tx.question.updateMany({
        where: {
          id: { in: valid.map((question) => question.id) },
          status: 'PENDING',
          subject: { lecturerAssignments: { some: { lecturerId: user.id } } },
        },
        data: {
          status: 'APPROVED',
          reviewedById: user.id,
          reviewedAt,
          reviewComment: null,
        },
      })).count;
    const validIds = new Set(valid.map((question) => question.id));
    const approvedRows = approvedCount ? await tx.question.findMany({ where: { id: { in: [...validIds] }, status: 'APPROVED', reviewedById: user.id, reviewedAt }, select: { id: true } }) : [];
    for (const question of valid.filter(q => approvedRows.some(row => row.id === q.id))) {
      await recordAudit(tx, { data: { actorId: user.id, action: 'Duyệt câu hỏi hàng loạt', entityType: 'Câu hỏi', entityId: question.id, diff: { metadata: { selfApproval: question.ownerId === user.id }, version: question.version } } });
    }
    await notifyQuestionsReviewed(tx, valid.filter(q => approvedRows.some(row => row.id === q.id)), true, user.id);
    const currentIds = new Set(questions.map((question) => question.id));
    const skippedIds = dto.ids.filter((id) => !approvedRows.some((row) => row.id === id));
    const errors = skippedIds.map((id) => ({ id, reason: validationErrors[id] ?? (currentIds.has(id) && validIds.has(id) ? 'Câu hỏi đã thay đổi khi duyệt, hãy tải lại trước khi thử lại' : currentIds.has(id) ? 'Câu hỏi chưa đạt yêu cầu hoặc không còn chờ duyệt' : 'Không thuộc phạm vi bạn được duyệt') }));
    return { approved: approvedRows.length, approvedIds: approvedRows.map((question) => question.id), skipped: skippedIds.length, skippedIds, errors };
    });
  }

  @Post(':id/reject')
  @UseGuards(CsrfGuard)
  async reject(
    @Param('id') id: string,
    @CurrentUser() user: AuthUser,
    @Body() dto: RejectQuestionDto,
  ) {
    return this.questions.reject(id, user, dto.reason, dto.version);
  }

  @Post(':id/archive')
  @UseGuards(CsrfGuard)
  async archive(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    await this.questions.ownedForManagement(id, user.id);
    return this.prisma.question.update({ where: { id }, data: { status: 'ARCHIVED' } });
  }
}
