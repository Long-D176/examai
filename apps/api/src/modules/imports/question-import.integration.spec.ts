import { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { PrismaService } from '../../prisma/prisma.service';
import type { AuthUser } from '../../shared/auth.types';
import { QuestionsService } from '../questions/questions.service';
import { ImportsController } from './imports.controller';
const url = process.env.DATABASE_URL ?? '';
if (!new URL(url).pathname.endsWith('_test'))
  throw new Error('Only *_test databases are permitted');
const prisma = new PrismaClient();
const questions = new QuestionsService(prisma as PrismaService);
const controller = new ImportsController(prisma as PrismaService, questions);
const suffix = `import-${Date.now()}`;
let owner: AuthUser, other: AuthUser, subjectId: string;
const file = (rows: unknown[]) =>
  ({
    originalname: 'questions.json',
    buffer: Buffer.from(JSON.stringify(rows)),
  }) as Express.Multer.File;
const raw = {
  question: 'Học máy là gì trong khoa học máy tính?',
  options: ['Học từ dữ liệu', 'Chỉ nhập tay', 'Không học', 'Chỉ lưu trữ'],
  correct_answer: 0,
  source: suffix,
};
describe('question import review transaction', () => {
  it.each([
    ['MZgiả đuôi CSV', 'Tệp không đúng định dạng hoặc bị hỏng. Hãy dùng tệp mẫu.'],
    ['question,option_a,option_b,option_c,option_d,correct_answer\n', 'Tệp không có dòng dữ liệu câu hỏi. Hãy dùng tệp mẫu.'],
  ])('từ chối tệp không đọc được hoặc không có dữ liệu và không tạo lô (%#)', async (payload, message) => {
    const where = { ownerId: owner.id };
    const previousCount = await prisma.importBatch.count({ where });
    const upload = { originalname: 'cau-hoi.csv', buffer: Buffer.from(payload) } as Express.Multer.File;
    await expect(controller.preview(upload, owner)).rejects.toMatchObject({ status: 400, message });
    expect(await prisma.importBatch.count({ where })).toBe(previousCount);
  });
  it('dịch lỗi cấu trúc CSV thành thông báo dòng và số cột', async () => {
    const file = {
      originalname: 'loi.csv',
      buffer: Buffer.from('a,b,c,d,e,f,g,h\n1,2,3,4,5,6,7,8\n1,2,3,4,5,6,7,8\n1,2'),
    } as Express.Multer.File;
    await expect(controller.preview(file, owner, subjectId)).rejects.toMatchObject({ status: 400, message: 'Dòng 4 có 2 cột, cần 8 cột' });
  });
  it.each([
    ['cau-hoi.tsv', 'Câu hỏi\tA\tOption B\toptionC\tĐáp án D\tCorrect Answer\nSố nào chia hết cho bốn?\tHai\tBốn\tSáu\tMười\t1'],
    ['cau-hoi.json', '[{"Câu hỏi":"Số nào chia hết cho bốn?","A":"Hai","Option B":"Bốn","optionC":"Sáu","Đáp án D":"Mười","Correct Answer":1}]'],
    ['cau-hoi.jsonl', '{"Câu hỏi":"Số nào chia hết cho bốn?","OPTIONS":["Hai","Bốn","Sáu","Mười"],"Correct Answer":1}\n'],
  ])('nhận tên cột biến thể trong %s', async (originalname, payload) => {
    const preview = await controller.preview({ originalname, buffer: Buffer.from(payload) } as Express.Multer.File, owner);
    expect(preview).toMatchObject({ total: 1, valid: 1, errors: [] });
    expect(preview.rows[0].data.options[1]).toMatchObject({ content: 'Bốn', isCorrect: true });
  });
  it('phân biệt cột phương án thiếu với phương án trùng', async () => {
    const preview = await controller.preview(file([{ question: raw.question, option_a: 'Một', option_b: 'Hai', correct_answer: 0 }]), owner);
    expect(preview.rows[0].errors[0].message).toContain('Thiếu cột phương án option_C, option_D.');
    expect(preview.rows[0].hints.map((hint) => hint.code)).not.toContain('DUPLICATE_OPTION');
  });
  beforeAll(async () => {
    vi.stubEnv('AI_PROVIDER', 'mock');
    const users = await Promise.all(
      ['owner', 'other'].map((name) =>
        prisma.user.create({
          data: {
            email: `${suffix}-${name}@test.local`,
            displayName: name,
            passwordHash: 'test',
            role: 'LECTURER',
          },
        }),
      ),
    );
    owner = { id: users[0].id, role: 'LECTURER', canReviewQuestions: false } as AuthUser;
    other = { ...owner, id: users[1].id };
    subjectId = (await prisma.subject.create({ data: { code: suffix, name: 'Học máy' } })).id;
    await prisma.lecturerSubject.createMany({
      data: [owner, other].map((u) => ({ lecturerId: u.id, subjectId })),
    });
  });
  afterAll(async () => {
    vi.unstubAllEnvs();
    if (subjectId) {
      await prisma.question.deleteMany({ where: { subjectId } });
      await prisma.subject.delete({ where: { id: subjectId } });
    }
    if (owner) {
      await prisma.importBatch.deleteMany({ where: { ownerId: owner.id } });
      await prisma.auditLog.deleteMany({ where: { actorId: owner.id } });
    }
    if (owner && other)
      await prisma.user.deleteMany({ where: { id: { in: [owner.id, other.id] } } });
    await prisma.$disconnect();
  });
  it('preview → repair invalid row → mock suggestions → commit AI provenance and PENDING', async () => {
    const batch = await controller.preview(
      file([
        { ...raw, id: 'flow-1' },
        { ...raw, question: 'Dữ liệu huấn luyện dùng để làm gì?', id: 'flow-2', correct_answer: '' },
      ]),
      owner,
    );
    expect(batch.total).toBe(2);
    expect(batch.valid).toBe(1);
    expect(batch.rows[1].rowNumber).toBe(2);
    const broken = batch.rows[1];
    const repaired = await controller.patchRow(
      batch.id,
      '2',
      {
        ...broken.data,
        options: broken.data.options.map((o, i) => ({ ...o, isCorrect: i === 0 })),
      },
      owner,
    );
    expect(repaired.status).toBe('VALID');
    // Chủ lô chỉ được phân công một môn: không gọi AI, trả môn duy nhất.
    expect(await controller.suggestSubject(batch.id, owner)).toMatchObject({
      subjectId,
      method: 'single',
    });
    expect((await controller.suggestDifficulty(batch.id, {}, owner)).rows).toHaveLength(2);
    const result = await controller.commit(
      batch.id,
      { subjectId, acceptAiDifficulty: true },
      owner,
    );
    expect(result.createdIds).toHaveLength(2);
    const stored = await prisma.question.findMany({ where: { id: { in: result.createdIds } } });
    expect(stored.every((q) => q.status === 'PENDING' && q.difficultySource === 'AI')).toBe(true);
    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { entityId: batch.id, action: 'QUESTION_IMPORT_COMMIT' },
    });
    expect(audit.diff).toMatchObject({ aiDifficultyCount: 2 });
    await expect(controller.patchRow(batch.id, '1', { excluded: true }, owner)).rejects.toThrow();
    await expect(controller.commit(batch.id, { subjectId }, owner)).rejects.toThrow();
    const q = await questions.owned(result.createdIds[0], owner.id);
    await questions.update(q.id, owner.id, {
      version: q.version,
      subjectId,
      content: q.content,
      options: q.options.map((o) => ({ content: o.content, isCorrect: o.isCorrect })),
      difficulty: q.difficulty === 'HARD' ? 'EASY' : 'HARD',
    });
    expect((await questions.owned(q.id, owner.id)).difficultySource).toBe('MANUAL');
  });
  it('denies cross-owner read, edit, suggestion and commit', async () => {
    const batch = await controller.preview(file([raw]), owner);
    for (const operation of [
      () => controller.get(batch.id, other),
      () => controller.patchRow(batch.id, '1', { excluded: true }, other),
      () => controller.suggestSubject(batch.id, other),
      () => controller.suggestDifficulty(batch.id, {}, other),
      () => controller.commit(batch.id, { subjectId }, other),
    ])
      await expect(operation()).rejects.toThrow('Không tìm thấy');
  });
  it('skips excluded and erroneous rows, preserves FILE/MANUAL and rejects >10 row numbers', async () => {
    const batch = await controller.preview(
      file([
        { ...raw, question: 'Tập kiểm thử được dùng khi nào?', id: 'source-file', difficulty: 'EASY' },
        { ...raw, question: 'Vì sao cần đánh giá mô hình?', id: 'source-manual' },
        { ...raw, correct_answer: '' },
        { ...raw, id: 'excluded' },
      ]),
      owner,
      subjectId,
    );
    await controller.patchRow(
      batch.id,
      '2',
      { ...batch.rows[1].data, difficulty: 'MEDIUM' },
      owner,
    );
    await controller.patchRow(batch.id, '4', { excluded: true }, owner);
    await expect(
      controller.suggestDifficulty(
        batch.id,
        { rowNumbers: Array.from({ length: 11 }, (_, i) => i + 1) },
        owner,
      ),
    ).rejects.toThrow();
    const result = await controller.commit(
      batch.id,
      { subjectId, acceptAiDifficulty: true },
      owner,
    );
    expect(result).toMatchObject({ imported: 2, rejected: 2 });
    const rows = await prisma.question.findMany({
      where: { id: { in: result.createdIds } },
      orderBy: { externalId: 'asc' },
    });
    expect(rows.map((r) => r.difficultySource)).toEqual(['FILE', 'MANUAL']);
  });
  it('keeps UNKNOWN when suggestions declined and prevents duplicate commit races', async () => {
    const raceRow = { ...raw, question: 'Thiên lệch xuất hiện từ đâu?', id: 'race' };
    const batch = await controller.preview(file([raceRow]), owner);
    await controller.suggestDifficulty(batch.id, {}, owner);
    const results = await Promise.allSettled([
      controller.commit(batch.id, { subjectId, acceptAiDifficulty: false }, owner),
      controller.commit(batch.id, { subjectId }, owner),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(
      await prisma.question.findFirst({ where: { source: suffix, externalId: 'race' } }),
    ).toMatchObject({ difficulty: 'UNKNOWN', difficultySource: null });
    const repeat = await controller.preview(file([raceRow]), owner);
    expect((await controller.commit(repeat.id, { subjectId }, owner)).skipped).toBe(1);
  });
  it('bỏ qua câu trùng hoàn toàn trong CSV và đối chiếu lại với ngân hàng khi nhập', async () => {
    const csv = (count: number) => ({
      originalname: 'cau-hoi.csv',
      buffer: Buffer.from([
        'question,option_A,option_B,option_C,option_D,correct_answer,source,difficulty',
        ...Array.from({ length: count }, () => 'Thu do cua Viet Nam la?,Ha Noi,Hue,Da Nang,Can Tho,0,kiem-thu,EASY'),
      ].join('\n')),
    }) as Express.Multer.File;
    const initial = await controller.preview(csv(2), owner, subjectId);
    expect(initial.summary).toMatchObject({ duplicates: 1 });
    expect(initial.rows[1].hints).toContainEqual(expect.objectContaining({ message: expect.stringContaining('Trùng hoàn toàn với dòng 1') }));
    const beforeCommit = await controller.preview(csv(1), owner, subjectId);
    expect(await controller.commit(initial.id, { subjectId }, owner)).toMatchObject({ imported: 1, skipped: 1 });
    expect(await controller.commit(beforeCommit.id, { subjectId }, owner)).toMatchObject({ imported: 0, skipped: 1 });
    const repeat = await controller.preview(csv(1), owner, subjectId);
    expect(repeat.rows[0].hints).toContainEqual(expect.objectContaining({ code: 'DUPLICATE_BANK' }));
  });
  it('enforces expiry and paginates all rows including errors', async () => {
    const batch = await controller.preview(
      file(Array.from({ length: 31 }, (_, i) => ({ ...raw, correct_answer: i % 2 ? 0 : '' }))),
      owner,
    );
    expect(batch.rows).toHaveLength(25);
    expect((await controller.get(batch.id, owner, '2')).rows[0].rowNumber).toBe(26);
    expect((await controller.get(batch.id, owner, '1', 'ERROR')).rows).toHaveLength(16);
    await prisma.importBatch.update({
      where: { id: batch.id },
      data: { createdAt: new Date(Date.now() - 1800001) },
    });
    await expect(controller.patchRow(batch.id, '1', { excluded: true }, owner)).rejects.toThrow(
      'hết hạn',
    );
    await expect(controller.suggestDifficulty(batch.id, {}, owner)).rejects.toThrow('hết hạn');
    await expect(controller.commit(batch.id, { subjectId }, owner)).rejects.toThrow('hết hạn');
  });
});
