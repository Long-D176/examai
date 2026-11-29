import { notifyReviewRequested } from '../notifications/notices';
import { SimilarQuestionsDto } from '../questions/similarity.dto';
import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiTags, ApiOkResponse, ApiOperation } from '@nestjs/swagger';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { CurrentUser, Roles } from '../../shared/auth.decorators';
import { AuthGuard } from '../../shared/auth.guard';
import type { AuthUser } from '../../shared/auth.types';
import { CsrfGuard } from '../../shared/csrf.guard';
import { RolesGuard } from '../../shared/roles.guard';
import { QuestionsService } from '../questions/questions.service';
import { CreateAiJobDto, SubjectCheckDto, UpdateAiCandidateDto } from './dto';
import { Throttle } from '@nestjs/throttler';
import { checkSubject } from './subject-check';
import { normalizeRichField } from '../../shared/rich-text';
import { publicCandidate, publicJob } from './public-job';

export function aiProvider(): string {
  return (process.env.AI_PROVIDER || 'mock').trim().toLowerCase();
}

type CandidatePayload = {
  questionHtml?: string;
  optionsHtml?: string[];
  explanationHtml?: string;
  question: string;
  options: string[];
  answer: number;
  explanation?: string;
  context?: string;
};

@ApiTags('ai')
@Controller('ai')
@UseGuards(AuthGuard, RolesGuard)
@Roles('LECTURER')
export class AiController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly questions: QuestionsService,
  ) {}
  /** Cấu hình hiển thị cho giao diện: có tắt, có phải demo, có bắt buộc tài liệu không. Không lộ provider, model, URL hay khoá. */
  @Get('config')
  config() {
    const provider = aiProvider();
    return { disabled: provider === 'disabled', isMock: provider === 'mock', requiresDocument: !['mock', 'disabled'].includes(provider) };
  }

  @Get('candidates/:id/similar')
  @ApiOperation({ summary: 'Gợi ý câu tương tự theo nội dung ứng viên hiện tại' })
  @ApiOkResponse({ type: SimilarQuestionsDto })
  async similar(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    const candidate = await this.prisma.aiGeneratedCandidate.findFirst({ where: { id, job: { ownerId: user.id } }, include: { job: true } });
    if (!candidate) throw new NotFoundException('Không tìm thấy câu AI');
    const payload = candidate.payload as unknown as CandidatePayload;
    return this.questions.similarTo({ id: candidate.acceptedQuestionId ?? '', content: payload.question ?? '', correctOption: payload.options?.[payload.answer] ?? '' }, candidate.job.requestedSubjectId, user);
  }

  @Post('jobs')
  @HttpCode(HttpStatus.ACCEPTED)
  @UseGuards(CsrfGuard)
  async create(@Body() dto: CreateAiJobDto, @CurrentUser() user: AuthUser) {
    if (aiProvider() === 'disabled') throw new ConflictException({ code: 'AI_DISABLED', message: 'Chức năng AI đang tắt trên máy chủ này' });
    await this.questions.ensureSubject(dto.subjectId);
    await this.questions.ensureSubjectAccess(user.id, dto.subjectId);
    // Provider thật không sinh câu khi không có nguồn: sinh "tự do" là nguyên nhân chính gây sai kiến thức.
    if (aiProvider() !== 'mock' && !dto.documentIds?.length)
      throw new BadRequestException({ code: 'AI_DOCUMENT_REQUIRED', message: 'Cần chọn ít nhất một tài liệu nguồn đã sẵn sàng để sinh câu hỏi bằng AI' });
    if (dto.documentIds?.length) {
      const count = await this.prisma.knowledgeDocument.count({
        where: { id: { in: dto.documentIds }, ownerId: user.id, status: 'READY' },
      });
      if (count !== dto.documentIds.length)
        throw new BadRequestException('Có tài liệu chưa sẵn sàng hoặc không thuộc bạn');
    }
    const chunks = dto.documentIds?.length ? await this.prisma.knowledgeChunk.findMany({
      where: { documentId: { in: dto.documentIds }, document: { ownerId: user.id, status: 'READY' } },
      select: { text: true },
    }) : [];
    const suggestedCount = chunks.filter(chunk => chunk.text.trim().length > 0).length * 3;
    const warnings = dto.documentIds?.length && dto.count > suggestedCount ? ['DOCUMENT_TOO_SHORT_FOR_COUNT'] : [];
    const provider = aiProvider();
    const job = await this.prisma.aiGenerationJob.create({
      data: {
        ownerId: user.id,
        provider,
        model: process.env.AI_MODEL || null,
        requestedSubjectId: dto.subjectId,
        requestedDifficulty: dto.difficulty,
        requestedCount: dto.count,
        quality: 'THOROUGH',
        documents: { create: (dto.documentIds ?? []).map((documentId) => ({ documentId })) },
      },
      select: { id: true, status: true, provider: true, createdAt: true },
    });
    return { ...publicJob(job), httpStatus: 202, warnings, ...(warnings.length ? { suggestedCount } : {}) };
  }
  @Post('subject-check')
  @HttpCode(HttpStatus.OK)
  @UseGuards(CsrfGuard)
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  @ApiOperation({ summary: 'Đối chiếu tài liệu với môn được phân công, không lưu kết quả' })
  async subjectCheck(@Body() dto: SubjectCheckDto, @CurrentUser() user: AuthUser) {
    const provider = aiProvider();
    if (provider === 'disabled') throw new ConflictException({ code: 'AI_DISABLED', message: 'Chức năng AI đang tắt trên máy chủ này' });
    await this.questions.ensureSubjectAccess(user.id, dto.subjectId);
    const document = await this.prisma.knowledgeDocument.findFirst({
      where: { id: dto.documentId, ownerId: user.id, status: 'READY' },
      select: { chunks: { select: { page: true, ordinal: true, text: true }, orderBy: [{ page: 'asc' }, { ordinal: 'asc' }] } },
    });
    if (!document) throw new NotFoundException('Không tìm thấy tài liệu');
    const subjects = await this.prisma.subject.findMany({
      where: { lecturerAssignments: { some: { lecturerId: user.id } } },
      orderBy: { id: 'asc' },
      select: {
        id: true, code: true, name: true,
        topics: { select: { name: true }, orderBy: { name: 'asc' }, take: 15 },
        ...(provider === 'mock' ? { questions: {
          where: { status: { not: 'ARCHIVED' as const }, OR: [{ ownerId: user.id }, { status: 'APPROVED' as const }, ...(user.canReviewQuestions ? [{ status: 'PENDING' as const }] : [])] },
          select: { content: true },
        } } : {}),
      },
    });
    return checkSubject(document.chunks, dto.subjectId, subjects, provider === 'mock');
  }

  @Get('jobs/:id')
  async get(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    const job = await this.prisma.aiGenerationJob.findFirst({
      where: { id, ownerId: user.id },
      // Không sắp xếp thì câu vừa sửa nhảy xuống cuối (Postgres trả hàng mới cập nhật sau cùng) và bị đánh số lại.
      include: { candidates: { orderBy: [{ slot: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }] } },
    });
    if (!job) throw new NotFoundException('Không tìm thấy AI job');
    return publicJob(job);
  }
  @Post('candidates/:id/accept')
  @UseGuards(CsrfGuard)
  async accept(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    // Tạo câu và đánh dấu ứng viên ACCEPTED trong cùng một giao dịch có khóa dòng ứng viên: lỗi giữa hai bước không còn
    // để lại ứng viên DRAFT đã có câu (mọi lần nhận lại đều 409), và hai lần bấm đồng thời không tạo hai câu.
    return this.prisma.$transaction(async (tx) => {
      const candidate = await tx.aiGeneratedCandidate.findFirst({
        where: { id, job: { ownerId: user.id } },
        include: { job: true },
      });
      if (!candidate) throw new NotFoundException('Không tìm thấy câu AI');
      await tx.$queryRaw`SELECT "id" FROM "AiGeneratedCandidate" WHERE "id" = ${id}::uuid FOR UPDATE`;
      const current = await tx.aiGeneratedCandidate.findUniqueOrThrow({ where: { id } });
      if (current.status !== 'DRAFT' || current.validationErrors)
        throw new BadRequestException('Ứng viên không hợp lệ hoặc đã xử lý');
      const source = `ai:${candidate.job.provider}`;
      // Ứng viên kẹt từ phiên bản cũ (câu đã tạo nhưng chưa đánh dấu): nối lại với câu đó thay vì báo trùng mãi.
      const existing = await tx.question.findFirst({
        where: { source, externalId: candidate.id, ownerId: user.id },
        include: { options: { orderBy: { position: 'asc' } } },
      });
      const payload = current.payload as unknown as CandidatePayload;
      const question = existing ?? await this.questions.create(
        user.id,
        {
          subjectId: candidate.job.requestedSubjectId,
          content: payload.question,
          contentHtml: payload.questionHtml,
          options: payload.options.map((content, index) => ({
            content,
            contentHtml: payload.optionsHtml?.[index] || undefined,
            isCorrect: index === payload.answer,
          })),
          explanation: payload.explanation,
          explanationHtml: payload.explanationHtml,
          context: payload.context,
          difficulty: candidate.job.requestedDifficulty,
          source,
          sourceType: 'ai-generated',
          externalId: candidate.id,
        },
        'PENDING',
        tx,
      );
      await tx.aiGeneratedCandidate.update({
        where: { id },
        data: { status: 'ACCEPTED', acceptedQuestionId: question.id },
      });
      if (!existing) await notifyReviewRequested(tx, question.subjectId, 1, user.id, `ai-accept:${id}`);
      return question;
    });
  }

  @Patch('candidates/:id')
  @UseGuards(CsrfGuard)
  async updateCandidate(
    @Param('id') id: string,
    @Body() dto: UpdateAiCandidateDto,
    @CurrentUser() user: AuthUser,
  ) {
    const candidate = await this.prisma.aiGeneratedCandidate.findFirst({
      where: { id, job: { ownerId: user.id } },
    });
    if (!candidate) throw new NotFoundException('Không tìm thấy câu AI');
    if (candidate.status !== 'DRAFT')
      throw new ConflictException('Chỉ có thể sửa câu AI chưa xử lý');
    const currentPayload = { ...candidate.payload as unknown as CandidatePayload };
    const question = normalizeRichField(dto.question, dto.questionHtml);
    const explanation = normalizeRichField(dto.explanation, dto.explanationHtml);
    const richOptions = dto.options.map((option, index) => normalizeRichField(option, dto.optionsHtml?.[index]));
    const options = richOptions.map((option) => option.text);
    if (question.text.length < 2) throw new BadRequestException('Nội dung câu hỏi phải có ít nhất 2 ký tự');
    if (
      options.some((option) => !option) ||
      new Set(options.map((option) => option.normalize('NFC').toLocaleLowerCase('vi'))).size !== 4
    ) {
      throw new BadRequestException('Bốn phương án phải khác nhau và không được để trống');
    }
    // Bản sửa thay toàn bộ định dạng; không giữ HTML cũ khi client chỉ gửi chữ thuần.
    delete currentPayload.questionHtml;
    delete currentPayload.optionsHtml;
    delete currentPayload.explanationHtml;
    const updated = await this.prisma.aiGeneratedCandidate.update({
      where: { id },
      data: {
        payload: {
          ...currentPayload,
          question: question.text,
          ...(question.html ? { questionHtml: question.html } : {}),
          options,
          ...(richOptions.some((option) => option.html) ? { optionsHtml: richOptions.map((option) => option.html ?? '') } : {}),
          answer: dto.answer,
          explanation: explanation.text || undefined,
          ...(explanation.html ? { explanationHtml: explanation.html } : {}),
        },
        validationErrors: Prisma.JsonNull,
      },
    });
    return publicCandidate(updated);
  }

  @Post('candidates/:id/reject')
  @UseGuards(CsrfGuard)
  async rejectCandidate(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    const candidate = await this.prisma.aiGeneratedCandidate.findFirst({
      where: { id, job: { ownerId: user.id } },
    });
    if (!candidate) throw new NotFoundException('Không tìm thấy câu AI');
    if (candidate.status !== 'DRAFT') throw new ConflictException('Câu AI đã được xử lý');
    return publicCandidate(await this.prisma.aiGeneratedCandidate.update({ where: { id }, data: { status: 'REJECTED' } }));
  }
}
