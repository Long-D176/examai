import { BadRequestException } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AiController } from './ai.controller';
import { validate } from 'class-validator';
import { CreateAiJobDto, SubjectCheckDto, UpdateAiCandidateDto } from './dto';

describe('Sửa câu AI có định dạng', () => {
  const plain = { question: 'Đề bài', options: ['Một', 'Hai', 'Ba', 'Bốn'], answer: 0, explanation: 'Lời giải' };
  function setup(generationMeta?: unknown) {
    const stored = { ...plain, questionHtml: '<strong>Cũ</strong>', optionsHtml: ['<em>Cũ</em>', '', '', ''], explanationHtml: '<u>Cũ</u>', context: 'Nguồn giữ lại' };
    const prisma = { aiGeneratedCandidate: {
      findFirst: vi.fn().mockResolvedValue({ id: 'c', status: 'DRAFT', payload: stored, generationMeta }),
      update: vi.fn().mockImplementation(async ({ data }) => data),
    } };
    return { ctrl: new AiController(prisma as never, {} as never), prisma };
  }
  it('vô hiệu hóa kết quả kiểm chứng khi sửa, giữ metadata nội bộ và ẩn model', async () => {
    const { ctrl, prisma } = setup({ model: 'private', attempts: 2, questionReview: { version: 1, rows: [{}] } });
    const result = await ctrl.updateCandidate('c', plain, user);
    expect(result.generationMeta).toEqual({ attempts: 2, questionReview: { version: 1, stale: true } });
    expect(prisma.aiGeneratedCandidate.update.mock.calls[0][0].data.generationMeta.model).toBe('private');
  });
  it('lọc script/thuộc tính, suy chữ thuần và giữ vị trí HTML phương án', async () => {
    const { ctrl } = setup();
    const result = await ctrl.updateCandidate('c', { ...plain,
      questionHtml: '<p onclick="evil()"><strong>Đề mới</strong><script>evil()</script></p>',
      optionsHtml: ['', '<em style="color:red">Hai mới</em>', '', ''],
      explanationHtml: '<p><u title="x">Giải mới</u></p>',
    }, user);
    expect(result).toMatchObject({ payload: { question: 'Đề mới', questionHtml: '<p><strong>Đề mới</strong></p>',
      options: ['Một', 'Hai mới', 'Ba', 'Bốn'], optionsHtml: ['', '<em>Hai mới</em>', '', ''],
      explanation: 'Giải mới', explanationHtml: '<p><u>Giải mới</u></p>', context: 'Nguồn giữ lại' } });
  });
  it.each([{}, { questionHtml: '<p>Đề bài</p>', optionsHtml: ['<p>Một</p>', '', '', ''], explanationHtml: '<p>Lời giải</p>' }])('bỏ HTML cũ khi sửa thành chữ thuần: %j', async (html) => {
    const { ctrl } = setup();
    const result = await ctrl.updateCandidate('c', { ...plain, ...html }, user);
    expect(result.payload).not.toHaveProperty('questionHtml');
    expect(result.payload).not.toHaveProperty('optionsHtml');
    expect(result.payload).not.toHaveProperty('explanationHtml');
  });
  it.each([
    { optionsHtml: ['<strong>Hai</strong>', '<em>hai</em>', '', ''] },
    { optionsHtml: ['<script>x()</script>', '', '', ''] },
    { questionHtml: '<strong>x</strong>' },
  ])('từ chối nội dung không hợp lệ sau lọc: %j', async (html) => {
    const { ctrl, prisma } = setup();
    await expect(ctrl.updateCandidate('c', { ...plain, ...html }, user)).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.aiGeneratedCandidate.update).not.toHaveBeenCalled();
  });
  it('DTO giới hạn HTML và yêu cầu đúng bốn chuỗi phương án', async () => {
    expect(await validate(Object.assign(new UpdateAiCandidateDto(), plain, { optionsHtml: ['', '', '', ''] }))).toHaveLength(0);
    for (const html of [{ questionHtml: 'x'.repeat(20001) }, { explanationHtml: 'x'.repeat(20001) }, { optionsHtml: ['', '', ''] }, { optionsHtml: ['', '', '', 1] }, { optionsHtml: ['', '', '', 'x'.repeat(8001)] }]) {
      expect((await validate(Object.assign(new UpdateAiCandidateDto(), plain, html))).length).toBeGreaterThan(0);
    }
  });
});

function controller() {
  const prisma = {
    knowledgeDocument: { count: vi.fn().mockResolvedValue(1) },
    knowledgeChunk: { findMany: vi.fn().mockResolvedValue([{ text: 'Có chữ' }]) },
    aiGenerationJob: { create: vi.fn().mockResolvedValue({ id: 'job', status: 'PENDING', provider: 'x', createdAt: new Date(0) }) },
  };
  const questions = { ensureSubject: vi.fn(), ensureSubjectAccess: vi.fn() };
  return { ctrl: new AiController(prisma as never, questions as never), prisma };
}
const user = { id: 'u1' } as never;
const dto = (documentIds?: string[]) => ({ subjectId: 's1', difficulty: 'EASY' as const, count: 2, documentIds });

describe('AI job creation', () => {
  it('accepts legacy FAST DTO but creates THOROUGH jobs', async () => {
    process.env.AI_PROVIDER = 'mock';
    const body = Object.assign(new CreateAiJobDto(), { ...dto(), subjectId: '11111111-1111-4111-8111-111111111111', quality: 'FAST' });
    expect(await validate(body, { whitelist: true, forbidNonWhitelisted: true })).toEqual([]);
    const { ctrl, prisma } = controller();
    await ctrl.create(body, user);
    expect(prisma.aiGenerationJob.create.mock.calls[0][0].data.quality).toBe('THOROUGH');
    expect(await validate(Object.assign(new SubjectCheckDto(), { documentId: body.subjectId, subjectId: body.subjectId }))).toEqual([]);
    expect((await validate(Object.assign(new SubjectCheckDto(), { documentId: 'bad', subjectId: 'bad' }))).length).toBe(2);
  });
  const original = { provider: process.env.AI_PROVIDER, model: process.env.AI_MODEL };
  afterEach(() => {
    process.env.AI_PROVIDER = original.provider;
    process.env.AI_MODEL = original.model;
  });

  it('keeps mock jobs without documents working (demo/test mode)', async () => {
    process.env.AI_PROVIDER = 'mock';
    const { ctrl, prisma } = controller();
    await expect(ctrl.create(dto(), user)).resolves.toMatchObject({ id: 'job', httpStatus: 202 });
    expect(prisma.aiGenerationJob.create.mock.calls[0][0].data.provider).toBe('mock');
    expect(ctrl.config()).toEqual({ disabled: false, isMock: true, requiresDocument: false });
  });

  it('refuses a real-provider job without a source document with a stable code', async () => {
    process.env.AI_PROVIDER = 'openai_compatible';
    process.env.AI_MODEL = 'qwen3:4b';
    const { ctrl, prisma } = controller();
    const error = await ctrl.create(dto([]), user).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(BadRequestException);
    expect((error as BadRequestException).getResponse()).toMatchObject({ code: 'AI_DOCUMENT_REQUIRED' });
    expect(prisma.aiGenerationJob.create).not.toHaveBeenCalled();
    await expect(ctrl.create(dto(['11111111-1111-4111-8111-111111111111']), user)).resolves.toMatchObject({ id: 'job' });
    expect(prisma.aiGenerationJob.create.mock.calls[0][0].data).toMatchObject({ provider: 'openai_compatible', model: 'qwen3:4b' });
    expect(ctrl.config()).toEqual({ disabled: false, isMock: false, requiresDocument: true });
  });
  it('tắt AI trước mọi truy cập dữ liệu hoặc tạo job', async () => {
    process.env.AI_PROVIDER = 'disabled';
    const { ctrl, prisma } = controller();
    expect(ctrl.config()).toMatchObject({ disabled: true, requiresDocument: false });
    const error = await ctrl.create(dto(), user).catch((e: unknown) => e);
    expect((error as BadRequestException).getStatus()).toBe(409);
    expect((error as BadRequestException).getResponse()).toMatchObject({ code: 'AI_DISABLED' });
    expect(prisma.aiGenerationJob.create).not.toHaveBeenCalled();
  });
  it('không trả tên provider hay model cho giảng viên', async () => {
    process.env.AI_PROVIDER = 'openai_compatible';
    process.env.AI_MODEL = 'model-bi-mat';
    const { ctrl, prisma } = controller();
    const row = { id: 'job', status: 'SUCCEEDED', provider: 'openai_compatible', model: 'model-bi-mat', candidates: [{ id: 'c', generationMeta: { provider: 'openai_compatible', model: 'model-bi-mat', attempts: 1 } }, { id: 'd', generationMeta: null }] };
    Object.assign(prisma.aiGenerationJob, { findFirst: vi.fn().mockResolvedValue(row) });
    const got = await ctrl.get('job', user);
    expect(JSON.stringify(got)).not.toMatch(/openai_compatible|model-bi-mat/);
    expect(got).toMatchObject({ id: 'job', isMock: false, candidates: [{ id: 'c', generationMeta: { attempts: 1 } }, { id: 'd', generationMeta: null }] });
    prisma.aiGenerationJob.create.mockResolvedValue({ id: 'job', status: 'PENDING', provider: 'openai_compatible', createdAt: new Date(0) });
    const created = await ctrl.create(dto(['doc']), user);
    expect(JSON.stringify(created)).not.toMatch(/openai_compatible|model-bi-mat/);
    expect(created).toMatchObject({ id: 'job', isMock: false });
  });
  it('cảnh báo vượt ba lần chunk có chữ nhưng vẫn tạo job', async () => {
    process.env.AI_PROVIDER = 'openai_compatible';
    const { ctrl, prisma } = controller();
    prisma.knowledgeChunk.findMany.mockResolvedValue([{ text: '  ' }, { text: 'Có chữ' }]);
    await expect(ctrl.create({ ...dto(['doc']), count: 5 }, user)).resolves.toMatchObject({ id: 'job', warnings: ['DOCUMENT_TOO_SHORT_FOR_COUNT'], suggestedCount: 3 });
    expect(prisma.aiGenerationJob.create).toHaveBeenCalledTimes(1);
    expect(prisma.knowledgeChunk.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { documentId: { in: ['doc'] }, document: { ownerId: 'u1', status: 'READY' } } }));
  });
  it('đúng ngưỡng không cảnh báo; tài liệu rỗng gợi ý không sinh', async () => {
    process.env.AI_PROVIDER = 'openai_compatible';
    const { ctrl, prisma } = controller();
    await expect(ctrl.create({ ...dto(['doc']), count: 3 }, user)).resolves.toMatchObject({ warnings: [] });
    prisma.knowledgeChunk.findMany.mockResolvedValue([{ text: '\n\t' }]);
    await expect(ctrl.create(dto(['doc']), user)).resolves.toMatchObject({ warnings: ['DOCUMENT_TOO_SHORT_FOR_COUNT'], suggestedCount: 0 });
  });
  it('không đếm chunk tài liệu không thuộc người gọi', async () => {
    process.env.AI_PROVIDER = 'openai_compatible';
    const { ctrl, prisma } = controller();
    prisma.knowledgeDocument.count.mockResolvedValue(0);
    await expect(ctrl.create(dto(['doc']), user)).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.knowledgeChunk.findMany).not.toHaveBeenCalled();
    expect(prisma.aiGenerationJob.create).not.toHaveBeenCalled();
  });
});
