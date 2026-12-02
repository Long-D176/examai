import { chooseSubject } from '../subject-combobox';
import { test, expect, type APIRequestContext } from '@playwright/test';
import { PrismaClient } from '@prisma/client';
import { authenticate, prefix, login } from './helpers';
import { mkdirSync, writeFileSync } from 'node:fs';
import { assertTestDatabase } from './safety';
import { createStoryExam } from './story';

function importFile(format: string) {
  const valid = { question: `QA100 ${format}: Một tuần dương lịch gồm bao nhiêu ngày?`, option_A: 'Bảy ngày', option_B: 'Năm ngày', option_C: 'Sáu ngày', option_D: 'Tám ngày', correct_answer: '0', source: 'qa100-import', external_id: `round2-${format}`, license: 'CC0', difficulty: 'EASY' };
  const rows = [valid, { ...valid, correct_answer: '4' }, { ...valid, option_B: '' }, { ...valid, option_B: ' BẢY NGÀY '.normalize('NFD') }, { ...valid, correct_answer: '' }];
  const columns = Object.keys(valid) as (keyof typeof valid)[];
  const content = format === 'json' ? JSON.stringify(rows) : format === 'jsonl' ? rows.map(row => JSON.stringify(row)).join('\n') : [columns.join(','), ...rows.map(row => columns.map(key => `"${row[key].replaceAll('"', '""')}"`).join(','))].join('\r\n');
  mkdirSync('test-results/qa100/fixtures', { recursive: true });
  const path = `test-results/qa100/fixtures/import-${format}.${format}`;
  writeFileSync(path, '\uFEFF' + content);
  return { path, buffer: Buffer.from('\uFEFF' + content), valid };
}

test('Q02 import ba định dạng qua UI, BOM tiếng Việt và lỗi theo dòng kể cả đáp án rỗng', async ({ page }) => {
  await login(page, 'lecturer@examai.local');
  for (const format of ['csv', 'json', 'jsonl']) {
    const file = importFile(format);
    await page.goto('/lecturer/questions');
    await page.getByRole('button', { name: 'Tải tệp câu hỏi', exact: true }).click();
    await page.locator('input[name="file"]').setInputFiles(file.path);
    const previewResponse = page.waitForResponse(r => r.url().endsWith('/imports/preview') && r.request().method() === 'POST');
    await page.getByRole('button', { name: 'Xem trước khi nhập', exact: true }).click();
    const response = await previewResponse;
    expect(response.status()).toBe(201);
    const preview = await response.json();
    expect(preview.total).toBe(5); expect(preview.valid).toBe(1);
    expect(preview.errors.map((e: { rowNumber: number; code: string }) => [e.rowNumber, e.code]).sort()).toEqual([[2, 'invalid_answer'], [3, 'empty_option'], [4, 'duplicate_options'], [5, 'invalid_answer']]);
    expect(preview.sample[0].content === file.valid.question).toBe(true);
    await expect(page.getByRole('article', { name: 'Dòng 2', exact: true })).toContainText('Thiếu hoặc sai đáp án đúng (A–D, hoặc 0–3 trong Excel/CSV)');
    await expect(page.getByRole('article', { name: 'Dòng 5', exact: true })).toContainText('Thiếu hoặc sai đáp án đúng (A–D, hoặc 0–3 trong Excel/CSV)');
    await expect(page.locator('.qi-stem').first()).toHaveText(file.valid.question);
    await page.screenshot({ path: `test-results/qa100/screenshots/q02-${format}.png`, mask: [page.locator('.qi-rows')] });
    await chooseSubject(page.getByRole('button', { name: 'Môn học', exact: true }), { index: 1 });
    const commitResponse = page.waitForResponse(r => /\/imports\/[^/]+\/commit$/.test(r.url()));
    await page.getByRole('button', { name: 'Nhập 1 câu (chờ duyệt)' }).click();
    expect((await commitResponse).status()).toBe(201);
    await expect(page.getByText(/Đã tạo 1 câu chờ duyệt/)).toBeVisible();
  }
});

test('Q03 import lại ba định dạng không nhân bản và chỉ tạo PENDING', async ({ request }) => {
  const { headers, data } = await fixture(request);
  assertTestDatabase(); const db = new PrismaClient();
  try {
    for (const format of ['csv', 'json', 'jsonl']) {
      const file = importFile(format);
      // Independent of Q02 ordering: first commit establishes the source, second must skip.
      for (let iteration = 0; iteration < 2; iteration++) {
        const response = await request.post(`${prefix}/imports/preview`, { headers, multipart: { file: { name: `repeat.${format}`, mimeType: 'application/octet-stream', buffer: file.buffer } } });
        expect(response.status()).toBe(201); const preview = await response.json();
        const committed = await request.post(`${prefix}/imports/${preview.id}/commit`, { headers, data: { subjectId: data.subjectId } });
        expect(committed.status()).toBe(201);
        if (iteration === 1) expect(await committed.json()).toMatchObject({ imported: 0, skipped: 1 });
        expect((await request.post(`${prefix}/imports/${preview.id}/commit`, { headers, data: { subjectId: data.subjectId } })).status()).toBe(400);
      }
      const questions = await db.question.findMany({ where: { source: file.valid.source, externalId: file.valid.external_id }, select: { status: true, license: true, content: true } });
      expect(questions.length).toBe(1); expect(questions[0].status).toBe('PENDING'); expect(questions[0].license).toBe('CC0');
      expect(questions[0].content === file.valid.question).toBe(true);
    }
  } finally { await db.$disconnect(); }
});

async function fixture(request: APIRequestContext) {
  assertTestDatabase();
  const db = new PrismaClient();
  const section = await db.courseSection.findUniqueOrThrow({ where: { code: 'DEMO-CS-01' } });
  await db.$disconnect();
  const { headers } = await authenticate(request, 'lecturer');
  const data = { subjectId: section.subjectId, content: 'Một tuần theo lịch thông thường có bao nhiêu ngày?', difficulty: 'EASY',
    options: ['Bảy ngày', 'Năm ngày', 'Sáu ngày', 'Tám ngày'].map((content, i) => ({ content, isCorrect: i === 0 })) };
  return { headers, data };
}

test('Q01 tạo thủ công từ chối sai số lượng, trống, trùng NFC và số đáp án đúng', async ({ request }) => {
  const { headers, data } = await fixture(request);
  const variants = [
    data.options.slice(0, 3), [...data.options, { content: 'Chín ngày', isCorrect: false }],
    data.options.map((o, i) => i === 1 ? { ...o, content: '   ' } : o),
    data.options.map((o, i) => i === 1 ? { ...o, content: '  BẢY NGÀY '.normalize('NFD') } : o),
    data.options.map(o => ({ ...o, isCorrect: false })),
    data.options.map((o, i) => ({ ...o, isCorrect: i < 2 })),
  ];
  for (const options of variants) expect((await request.post(`${prefix}/questions`, { headers, data: { ...data, options } })).status()).toBe(400);
  const valid = await request.post(`${prefix}/questions`, { headers, data });
  expect(valid.status()).toBe(201); expect((await valid.json()).status).toBe('DRAFT');
});

test('Q04 UNKNOWN bị chặn duyệt và phân loại độ khó cho phép duyệt', async ({ request }) => {
  const { headers, data } = await fixture(request);
  const created = await request.post(`${prefix}/questions`, { headers, data: { ...data, difficulty: 'UNKNOWN' } });
  expect(created.status()).toBe(201); const q = await created.json();
  expect((await request.post(`${prefix}/questions/${q.id}/submit-review`, { headers })).status()).toBe(201);
  expect((await request.post(`${prefix}/questions/${q.id}/approve`, { headers, data: { version: q.version } })).status()).toBe(400);
  const changed = await request.patch(`${prefix}/questions/${q.id}`, { headers, data: { ...data, version: q.version } });
  expect(changed.status()).toBe(200); const v2 = await changed.json();
  expect(v2.difficulty).toBe('EASY');
  expect((await request.post(`${prefix}/questions/${q.id}/approve`, { headers, data: { version: v2.version } })).status()).toBe(201);
});

test('Q05 từ chối có lý do và người duyệt bản cũ không duyệt được bản đã sửa', async ({ request }) => {
  const { headers, data } = await fixture(request);
  const created = await request.post(`${prefix}/questions`, { headers, data });
  expect(created.status()).toBe(201); const q = await created.json();
  expect((await request.post(`${prefix}/questions/${q.id}/submit-review`, { headers })).status()).toBe(201);
  expect((await request.post(`${prefix}/questions/${q.id}/reject`, { headers, data: { reason: '', version: q.version } })).status()).toBe(400);
  const rejected = await request.post(`${prefix}/questions/${q.id}/reject`, { headers, data: { reason: 'Cần làm rõ cách diễn đạt', version: q.version } });
  expect(rejected.status()).toBe(201);
  expect((await request.get(`${prefix}/questions/${q.id}`)).status()).toBe(200);
  const draft = await (await request.get(`${prefix}/questions/${q.id}`)).json();
  expect(draft.status).toBe('DRAFT'); expect(draft.reviewComment).toBe('Cần làm rõ cách diễn đạt');
  expect((await request.post(`${prefix}/questions/${q.id}/submit-review`, { headers })).status()).toBe(201);
  const seen = await (await request.get(`${prefix}/questions/${q.id}`)).json();
  const edited = await request.patch(`${prefix}/questions/${q.id}`, { headers, data: { ...data, version: seen.version, content: 'Một tuần dương lịch gồm tổng cộng bao nhiêu ngày?' } });
  expect(edited.status()).toBe(200); const current = await edited.json();
  expect(current.version).toBe(seen.version + 1);
  expect((await request.post(`${prefix}/questions/${q.id}/approve`, { headers, data: { version: seen.version } })).status()).toBe(409);
  expect((await (await request.get(`${prefix}/questions/${q.id}`)).json()).status).toBe('PENDING');
  expect((await request.post(`${prefix}/questions/${q.id}/approve`, { headers, data: { version: current.version } })).status()).toBe(201);
});

test('Q06 sửa APPROVED về PENDING tăng version, archive và không xóa câu đã dùng', async ({ request }) => {
  const exam = await createStoryExam(request, 'QA100 Q06 câu đã dùng');
  const { headers } = await fixture(request);
  const detail = await (await request.get(`${prefix}/exams/${exam.id}`)).json();
  const id = detail.selections[0].questionId;
  const before = await (await request.get(`${prefix}/questions/${id}`)).json();
  const edit = await request.patch(`${prefix}/questions/${id}`, { headers, data: { version: before.version, subjectId: before.subjectId, difficulty: before.difficulty, options: before.options.map((o: { content: string; isCorrect: boolean }) => ({ content: o.content, isCorrect: o.isCorrect })), content: 'Nội dung đã được sửa cần người duyệt kiểm tra lại?' } });
  expect(edit.status()).toBe(200); const changed = await edit.json();
  expect(changed.status).toBe('PENDING'); expect(changed.version).toBe(before.version + 1);
  expect((await request.post(`${prefix}/questions/${id}/archive`, { headers })).status()).toBe(201);
  expect((await (await request.get(`${prefix}/questions/${id}`)).json()).status).toBe('ARCHIVED');
  expect((await request.delete(`${prefix}/questions/${id}`, { headers })).status()).toBe(404);
  expect((await request.get(`${prefix}/questions/${id}`)).status()).toBe(200);
  const after = await (await request.get(`${prefix}/exams/${exam.id}`)).json();
  // Compare privately: failures must never print the snapshot's answer keys.
  expect(JSON.stringify(after.questions) === JSON.stringify(detail.questions)).toBe(true);
});
