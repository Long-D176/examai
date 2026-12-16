import { recordAudit } from '../../shared/audit-log';
import { notifyQuestionsReviewed, notifyReviewRequested } from '../notifications/notices';
import { findSimilar, NEAR_DUPLICATE_SCORE, similarityLevel, similarityMinScore, type SimilarityDocument } from './similarity';
import { rerankSimilar } from './similarity-embedding';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, QuestionStatus } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import type { AuthUser } from '../../shared/auth.types';
import { CreateQuestionDto, UpdateQuestionDto } from './dto';
import { normalizeRichField } from '../../shared/rich-text';
import { assessQuestionQuality, type QualityQuestion } from './question-quality';
import { questionRuleErrors, type QuestionRuleInput } from './question-rules';

export const QUESTION_CHANGED_MESSAGE = 'Câu hỏi đã được sửa sau khi bạn mở, hãy tải lại và xem lại trước khi duyệt';
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

@Injectable()
export class QuestionsService {
  constructor(private readonly prisma: PrismaService) {}

  similarityVisibility(user: AuthUser): Prisma.QuestionWhereInput {
    return { OR: [{ ownerId: user.id }, { status: 'APPROVED' }, ...(user.canReviewQuestions ? [{ status: 'PENDING' as const }] : [])] };
  }

  async similarQuestion(id: string, user: AuthUser) {
    const question = await this.prisma.question.findFirst({ where: { id, ...this.similarityVisibility(user) }, include: { options: true } });
    if (!question) throw new NotFoundException('Không tìm thấy câu hỏi');
    return this.similarTo({ id, content: question.content, correctOption: question.options.find(o => o.isCorrect)?.content ?? '' }, question.subjectId, user);
  }

  async similarTo(target: SimilarityDocument, subjectId: string, user: AuthUser) {
    await this.ensureSubjectAccess(user.id, subjectId);
    const rows = await this.prisma.question.findMany({ where: { subjectId, status: { not: 'ARCHIVED' }, id: { not: target.id || undefined }, ...this.similarityVisibility(user) }, select: { id: true, content: true, status: true, difficulty: true, options: { where: { isCorrect: true }, select: { content: true } } } });
    const corpus = rows.map(row => ({ id: row.id, content: row.content, correctOption: row.options[0]?.content ?? '' }));
    // Lấy 30 ứng viên đầu theo lexical, không đặt sàn điểm: câu viết lại cùng ý thường có điểm chữ thấp nhưng vẫn
    // đứng đầu danh sách (đo: câu gốc nằm trong top 30 ở 60/60 ca), để embedding (nếu bật) có cơ hội xếp lại.
    const lexical = findSimilar(target, corpus, { limit: 30, minScore: 0 }).map(hit => ({ ...hit, lexical: hit.score }));
    const ranked = await rerankSimilar(target, corpus, lexical);
    const minScore = similarityMinScore(process.env.SIMILARITY_MIN_SCORE, ranked.method);
    const byId = new Map(rows.map(row => [row.id, row]));
    return { method: ranked.method, items: ranked.hits.filter(hit => hit.score >= minScore || (hit.lexical ?? 0) >= NEAR_DUPLICATE_SCORE).slice(0, 5).map(hit => {
      const row = byId.get(hit.id)!;
      return { questionId: row.id, score: hit.score, level: similarityLevel(hit.score, ranked.method, hit.lexical ?? hit.score), content: row.content, status: row.status, difficulty: row.difficulty, correctOption: row.options[0]?.content ?? '' };
    }) };
  }

  /**
   * Lọc HTML rich text và đồng bộ bản chữ thuần vào `content` trước khi kiểm tra: mọi luật (trùng phương án,
   * chất lượng, tìm kiếm, AI) chạy trên đúng chữ thí sinh nhìn thấy.
   */
  private prepareRich(dto: CreateQuestionDto) {
    const stem = normalizeRichField(dto.content, dto.contentHtml);
    const explanation = normalizeRichField(dto.explanation, dto.explanationHtml);
    dto.content = stem.text;
    dto.explanation = explanation.text || undefined;
    const options = dto.options.map((option) => {
      const field = normalizeRichField(option.content, option.contentHtml);
      option.content = field.text;
      return { content: field.text, contentHtml: field.html, isCorrect: option.isCorrect, fixedPosition: option.fixedPosition ?? false };
    });
    return { contentHtml: stem.html, explanationHtml: explanation.html, options };
  }

  /** Luật chung trong `question-rules.ts`: soạn tay, câu AI và import cùng kiểm một chỗ. */
  validate(dto: QuestionRuleInput) {
    const errors = questionRuleErrors(dto);
    if (errors.length) throw new BadRequestException(errors.map((e) => e.message).join('; '));
  }

  validateForApproval(dto: QualityQuestion) {
    const errors = assessQuestionQuality(dto).filter((issue) => issue.severity === 'ERROR');
    if (errors.length) throw new BadRequestException(errors.map((issue) => issue.message).join('; '));
  }

  async ensureSubject(subjectId: string) {
    if (
      !(await this.prisma.subject.findUnique({ where: { id: subjectId }, select: { id: true } }))
    ) {
      throw new BadRequestException('Môn học không tồn tại');
    }
  }

  async ensureSubjectAccess(lecturerId: string, subjectId: string) {
    const assignment = await this.prisma.lecturerSubject.findUnique({
      where: { lecturerId_subjectId: { lecturerId, subjectId } },
      select: { lecturerId: true },
    });
    if (!assignment) throw new ForbiddenException('Bạn chưa được phân công môn học này');
  }

  /** `client` cho phép tạo câu trong giao dịch của nơi gọi (vd nhận câu AI), để tạo câu và cập nhật nguồn cùng commit. */
  /**
   * `extra.accessChecked`: nơi gọi đã kiểm môn và phân công trong giao dịch của nó (vd commit import hàng trăm dòng),
   * bỏ hai truy vấn lặp cho mỗi câu. `difficultySource`/`aiAudit` cho nguồn có độ khó do file hoặc AI gợi ý.
   */
  async create(
    ownerId: string,
    dto: CreateQuestionDto,
    status: QuestionStatus = 'DRAFT',
    client: Prisma.TransactionClient = this.prisma,
    extra: { accessChecked?: boolean; difficultySource?: string | null; aiAudit?: Prisma.InputJsonValue } = {},
  ) {
    const rich = this.prepareRich(dto);
    this.validate(dto);
    if (!extra.accessChecked) {
      await this.ensureSubject(dto.subjectId);
      await this.ensureSubjectAccess(ownerId, dto.subjectId);
    }
    try {
      return await client.question.create({
        data: {
          ...(extra.difficultySource !== undefined ? { difficultySource: extra.difficultySource } : {}),
          ...(extra.aiAudit !== undefined ? { aiAudit: extra.aiAudit } : {}),
          ownerId,
          subjectId: dto.subjectId,
          content: dto.content.trim(),
          contentHtml: rich.contentHtml,
          explanation: dto.explanation?.trim() || null,
          explanationHtml: rich.explanationHtml,
          context: dto.context?.trim() || null,
          difficulty: dto.difficulty,
          bloomLevel: dto.bloomLevel,
          source: dto.source ?? 'manual',
          sourceType: dto.sourceType,
          license: dto.license,
          externalId: dto.externalId,
          status,
          options: {
            create: rich.options.map((option, position) => ({
              content: option.content.trim(),
              contentHtml: option.contentHtml,
              position,
              isCorrect: option.isCorrect,
              fixedPosition: option.fixedPosition,
            })),
          },
        },
        include: { options: { orderBy: { position: 'asc' } } },
      });
    } catch (error) {
      if (String(error).includes('Unique constraint'))
        throw new ConflictException('Câu hỏi nguồn này đã tồn tại');
      throw error;
    }
  }

  async owned(id: string, ownerId: string) {
    const question = await this.prisma.question.findFirst({
      where: { id, ownerId },
      include: { options: { orderBy: { position: 'asc' } } },
    });
    if (!question) throw new NotFoundException('Không tìm thấy câu hỏi');
    return question;
  }

  async ownedForManagement(id: string, ownerId: string) {
    const question = await this.owned(id, ownerId);
    await this.ensureSubjectAccess(ownerId, question.subjectId);
    return question;
  }

  async reviewable(id: string, reviewer: AuthUser) {
    if (!reviewer.canReviewQuestions)
      throw new ForbiddenException('Bạn chưa được phân quyền duyệt câu hỏi');
    const question = await this.prisma.question.findFirst({
      where: {
        id,
        status: 'PENDING',
        subject: { lecturerAssignments: { some: { lecturerId: reviewer.id } } },
      },
      include: { options: { orderBy: { position: 'asc' } } },
    });
    if (!question)
      throw new NotFoundException('Không tìm thấy câu hỏi chờ duyệt trong môn phụ trách');
    return question;
  }

  /**
   * Duyệt trong một giao dịch có khóa dòng: nội dung được kiểm tra chính là nội dung được duyệt, và nếu client gửi
   * phiên bản đang xem thì câu đã bị sửa sau đó sẽ bị từ chối (409) thay vì được duyệt ở bản chưa ai đọc.
   */
  async approve(id: string, reviewer: AuthUser, expectedVersion?: number) {
    if (!reviewer.canReviewQuestions)
      throw new ForbiddenException('Bạn chưa được phân quyền duyệt câu hỏi');
    return this.prisma.$transaction(async (tx) => {
      await this.lockRows(tx, [id]);
      const question = await tx.question.findFirst({
        where: {
          id,
          status: 'PENDING',
          subject: { lecturerAssignments: { some: { lecturerId: reviewer.id } } },
        },
        include: { options: { orderBy: { position: 'asc' } } },
      });
      if (!question)
        throw new NotFoundException('Không tìm thấy câu hỏi chờ duyệt trong môn phụ trách');
      if (expectedVersion !== undefined && question.version !== expectedVersion)
        throw new ConflictException(QUESTION_CHANGED_MESSAGE);
      this.validateForApproval(question);
      await recordAudit(tx, { data: { actorId: reviewer.id, action: 'Duyệt câu hỏi', entityType: 'Câu hỏi', entityId: id, diff: { metadata: { selfApproval: question.ownerId === reviewer.id }, version: question.version } } });
      await notifyQuestionsReviewed(tx, [question], true, reviewer.id);
      return tx.question.update({
        where: { id },
        data: { status: 'APPROVED', reviewedById: reviewer.id, reviewedAt: new Date(), reviewComment: null },
      });
    });
  }

  /** Từ chối về DRAFT với cùng quy tắc như duyệt: khóa dòng, câu phải còn PENDING, phiên bản đang xem phải khớp. */
  async reject(id: string, reviewer: AuthUser, reason: string, expectedVersion?: number) {
    if (!reviewer.canReviewQuestions)
      throw new ForbiddenException('Bạn chưa được phân quyền duyệt câu hỏi');
    return this.prisma.$transaction(async (tx) => {
      await this.lockRows(tx, [id]);
      const question = await tx.question.findFirst({
        where: { id, status: 'PENDING', subject: { lecturerAssignments: { some: { lecturerId: reviewer.id } } } },
        select: { id: true, version: true, ownerId: true },
      });
      if (!question)
        throw new NotFoundException('Không tìm thấy câu hỏi chờ duyệt trong môn phụ trách');
      if (expectedVersion !== undefined && question.version !== expectedVersion)
        throw new ConflictException(QUESTION_CHANGED_MESSAGE);
      await notifyQuestionsReviewed(tx, [question], false, reviewer.id);
      return tx.question.update({
        where: { id },
        data: { status: 'DRAFT', reviewedById: reviewer.id, reviewedAt: new Date(), reviewComment: reason },
      });
    });
  }

  /** Khóa dòng câu hỏi theo thứ tự id cố định để hai lượt duyệt hàng loạt không khóa chéo nhau. */
  async lockRows(tx: Prisma.TransactionClient, ids: string[]) {
    const valid = ids.filter((id) => UUID_PATTERN.test(id));
    if (valid.length)
      await tx.$queryRaw`SELECT "id" FROM "Question" WHERE "id" = ANY(${valid}::uuid[]) ORDER BY "id" FOR UPDATE`;
  }

  async update(id: string, ownerId: string, dto: UpdateQuestionDto) {
    const rich = this.prepareRich(dto);
    this.validate(dto);
    await this.ensureSubject(dto.subjectId);
    await this.ownedForManagement(id, ownerId);
    await this.ensureSubjectAccess(ownerId, dto.subjectId);
    return this.prisma.$transaction(async (tx) => {
      // Đọc lại trạng thái sau khi khóa: một lượt duyệt chạy xen giữa không được để bản vừa sửa giữ APPROVED.
      await this.lockRows(tx, [id]);
      const current = await tx.question.findUnique({ where: { id }, include: { options: { orderBy: { position: 'asc' } } } });
      if (!current) throw new NotFoundException('Không tìm thấy câu hỏi');
      if (current.version !== dto.version) throw new ConflictException(QUESTION_CHANGED_MESSAGE);
      if (current.status === 'ARCHIVED') throw new ConflictException('Không thể sửa câu đã lưu trữ');
      if (current.status === 'APPROVED' || current.status === 'PENDING') await notifyReviewRequested(tx, dto.subjectId, 1, ownerId);
      await tx.questionOption.deleteMany({ where: { questionId: id } });
      return tx.question.update({
        where: { id },
        data: {
          subjectId: dto.subjectId,
          content: dto.content.trim(),
          contentHtml: rich.contentHtml,
          explanation: dto.explanation?.trim() || null,
          explanationHtml: rich.explanationHtml,
          context: dto.context?.trim() || null,
          difficulty: dto.difficulty,
          difficultySource: dto.difficulty !== current.difficulty ? 'MANUAL' : current.difficultySource,
          bloomLevel: dto.bloomLevel,
          source: dto.source ?? current.source,
          sourceType: dto.sourceType,
          license: dto.license,
          externalId: dto.externalId,
          status: current.status === 'APPROVED' ? 'PENDING' : current.status,
          version: { increment: 1 },
          revisions: { create: { version: current.version, actorId: ownerId, before: JSON.parse(JSON.stringify(current)) } },
          reviewedAt: null,
          reviewedById: null,
          reviewComment: null,
          options: {
            create: rich.options.map((option, position) => ({
              content: option.content.trim(),
              contentHtml: option.contentHtml,
              position,
              isCorrect: option.isCorrect,
              fixedPosition: option.fixedPosition,
            })),
          },
        },
        include: { options: { orderBy: { position: 'asc' } } },
      });
    });
  }
}
