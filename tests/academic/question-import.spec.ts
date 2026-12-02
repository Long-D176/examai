import ExcelJS from '../../apps/api/node_modules/exceljs';
import { expect, test } from '@playwright/test';
import { PrismaClient } from '@prisma/client';
import { login } from '../e2e/helpers';
import { readFileSync, mkdirSync } from 'node:fs';
const database = process.env.DATABASE_URL ?? '';
if (!new URL(database).pathname.endsWith('_test'))
  throw new Error('Only *_test databases are permitted');
const prisma = new PrismaClient();
const createdIds: string[] = [];
const batches: string[] = [];
// Cần ít nhất hai môn được phân công để giao diện để trống ô Môn học và gọi AI đề xuất (một môn thì chọn sẵn, D112).
let extraSubjectId = '';
test.beforeAll(async () => {
  const lecturer = await prisma.user.findUniqueOrThrow({ where: { email: 'lecturer@examai.local' }, select: { id: true } });
  const subject = await prisma.subject.create({ data: { code: `QI-SPEC-${Date.now()}`, name: 'Môn phụ kiểm thử nhập câu' } });
  extraSubjectId = subject.id;
  await prisma.lecturerSubject.create({ data: { lecturerId: lecturer.id, subjectId: subject.id } });
});
test.afterAll(async () => {
  await prisma.question.deleteMany({ where: { id: { in: createdIds } } });
  await prisma.auditLog.deleteMany({
    where: { entityType: 'ImportBatch', entityId: { in: batches } },
  });
  await prisma.importBatch.deleteMany({ where: { id: { in: batches } } });
  if (extraSubjectId) {
    await prisma.lecturerSubject.deleteMany({ where: { subjectId: extraSubjectId } });
    await prisma.subject.deleteMany({ where: { id: extraSubjectId } });
  }
  await prisma.$disconnect();
});
for (const variant of ['light', 'dark-mobile'] as const)
  test(`question import three steps ${variant}`, async ({ page }) => {
    await page.setViewportSize(
      variant === 'light' ? { width: 1440, height: 1000 } : { width: 390, height: 844 },
    );
    if (variant === 'dark-mobile') await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.addInitScript(
      (theme) => {
        localStorage.setItem('examai-theme', theme);
        document.documentElement.dataset.theme = theme;
      },
      variant === 'light' ? 'light' : 'dark',
    );
    await login(page, 'lecturer@examai.local');
    await page.goto('/lecturer/questions');
    await page.getByRole('button', { name: 'Tải tệp câu hỏi', exact: true }).click();
    const panel = page.locator('.question-import');
    await expect(panel.getByRole('button', { name: 'Môn học', exact: true })).toHaveText('Để AI đề xuất');
    const name = variant === 'light' ? 'cau-hoi-hoc-may.xlsx' : 'cau-hoi-chua-co-do-kho.xlsx';
    const downloadPromise = page.waitForEvent('download');
    await panel.getByRole('button', { name: 'Tải mẫu CSV' }).click();
    expect((await downloadPromise).suggestedFilename()).toContain('.csv');
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(readFileSync(`tests/fixtures/question-import/${name}`) as never);
    const sheet = workbook.worksheets[0];
    let sourceColumn = 0;
    sheet.getRow(1).eachCell((cell, col) => {
      if (String(cell.value) === 'source') sourceColumn = col;
    });
    if (!sourceColumn) {
      sourceColumn = sheet.columnCount + 1;
      sheet.getRow(1).getCell(sourceColumn).value = 'source';
    }
    const sourceKey = `question-import-e2e-${variant}-${Date.now()}`;
    for (let r = 2; r <= sheet.rowCount; r++)
      sheet.getRow(r).getCell(sourceColumn).value = sourceKey;
    await panel
      .getByLabel('Tệp câu hỏi')
      .setInputFiles({
        name,
        mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        buffer: Buffer.from(await workbook.xlsx.writeBuffer()),
      });
    const responsePromise = page.waitForResponse((r) => r.url().endsWith('/imports/preview'));
    await panel.getByRole('button', { name: 'Xem trước khi nhập', exact: true }).click();
    const response = await responsePromise;
    expect(response.status()).toBe(201);
    const preview = await response.json();
    batches.push(preview.id);
    expect(preview.total).toBe(8);
    expect(preview.valid).toBe(6);
    await expect(panel.getByText('AI đề xuất · mock (demo)', { exact: true })).toBeVisible();
    await panel.getByRole('button', { name: 'Dùng môn này' }).click();
    const broken = preview.rows.find((r: { status: string }) => r.status === 'ERROR');
    await panel.getByRole('button', { name: 'Lỗi', exact: true }).click();
    const row = panel.getByRole('article', { name: `Dòng ${broken.rowNumber}`, exact: true });
    await row.getByRole('button', { name: 'Sửa', exact: true }).click();
    await row
      .getByLabel('Câu hỏi', { exact: true })
      .fill(`Câu hỏi tổng hợp thử nhập ${variant} ${Date.now()}`);
    for (let i = 0; i < 4; i++)
      await row
        .getByLabel(`Phương án ${String.fromCharCode(65 + i)}`, { exact: true })
        .fill(['Một', 'Hai', 'Ba', 'Bốn'][i]);
    await row.getByRole('radio', { name: 'A', exact: true }).check();
    // Rich text ở bước rà soát: in đậm đề bài và một phương án.
    for (const label of ['Câu hỏi', 'Phương án A']) {
      await row.getByLabel(label, { exact: true }).selectText();
      await page.keyboard.press('Control+B');
    }
    mkdirSync('test-results/question-import', { recursive: true });
    await row.getByLabel('Phương án B', { exact: true }).click();
    await row.screenshot({ path: `test-results/question-import/${variant}-editor.png`, animations: 'disabled' });
    await row.getByRole('button', { name: 'Lưu dòng', exact: true }).click();
    await expect(row).toHaveCount(0);
    await panel.getByRole('button', { name: 'Tất cả', exact: true }).click();
    await expect(panel.locator('.qi-rows')).not.toHaveAttribute('aria-busy', 'true');
    const edited = panel.getByRole('article', { name: `Dòng ${broken.rowNumber}`, exact: true });
    await expect(edited.locator('.qi-stem strong')).toBeVisible();
    await expect(edited.locator('.qi-options strong')).toHaveText('Một');
    const first = panel.getByRole('article', { name: 'Dòng 1', exact: true });
    await first.getByRole('button', { name: 'Bỏ câu hỏi', exact: true }).click();
    await expect(first).toContainText('Đã bỏ');
    await first.getByRole('button', { name: 'Lấy lại', exact: true }).click();
    if (variant === 'dark-mobile') {
      await panel.getByRole('button', { name: 'Đề xuất độ khó', exact: true }).click();
      await expect(
        panel.getByRole('button', { name: 'Đề xuất độ khó', exact: true }),
      ).toBeEnabled();
      await expect(panel.locator('.qi-row .qi-ai').first()).toContainText('mock (demo)');
    }
    mkdirSync('test-results/question-import', { recursive: true });
    await panel.scrollIntoViewIfNeeded();
    await page.screenshot({
      path: `test-results/question-import/${variant}-review.png`,
      fullPage: false, animations: 'disabled',
    });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
    const commitPromise = page.waitForResponse((r) => /\/imports\/[^/]+\/commit$/.test(r.url()));
    await panel.getByRole('button', { name: /^Nhập \d+ câu \(chờ duyệt\)$/ }).click();
    const commit = await commitPromise;
    expect(commit.status()).toBe(201);
    const result = await commit.json();
    createdIds.push(...result.createdIds);
    await expect(panel.getByRole('heading', { name: 'Nhập câu hỏi hoàn tất' })).toBeVisible();
    expect(result.imported).toBeGreaterThan(0);
    // Định dạng phải theo câu vào ngân hàng.
    expect(
      await prisma.question.count({
        where: { id: { in: result.createdIds }, contentHtml: { contains: '<strong>' } },
      }),
    ).toBe(1);
    if (variant === 'dark-mobile')
      expect(
        await prisma.question.count({
          where: { id: { in: result.createdIds }, difficultySource: 'AI' },
        }),
      ).toBeGreaterThan(0);
    await page.screenshot({
      path: `test-results/question-import/${variant}-complete.png`,
      fullPage: true,
    });
    await panel.getByRole('button', { name: 'Chỉnh sửa', exact: true }).first().click();
    await expect(page).toHaveURL(/\/lecturer\/questions\/[^/]+\/edit/);
  });

test('import HTTP enforces lecturer role and CSRF', async ({ request }) => {
  const loginResponse = await request.post('/api/v1/auth/login', { data: { email: 'lecturer@examai.local', password: 'Demo123!' } });
  expect(loginResponse.status()).toBe(201);
  const { csrfToken } = await loginResponse.json();
  const previewResponse = await request.post('/api/v1/imports/preview', {
    headers: { 'x-csrf-token': csrfToken },
    multipart: { file: { name: 'security.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify([{ question: 'Câu tổng hợp kiểm tra quyền', options: ['Một', 'Hai', 'Ba', 'Bốn'], correct_answer: 0 }])) } },
  });
  expect(previewResponse.status()).toBe(201);
  const batch = await previewResponse.json(); batches.push(batch.id);
  expect((await request.patch(`/api/v1/imports/${batch.id}/rows/1`, { data: { excluded: true } })).status()).toBe(403);
  expect((await request.post(`/api/v1/imports/${batch.id}/suggest-difficulty`, { data: {} })).status()).toBe(403);
  const invalid = await request.patch(`/api/v1/imports/${batch.id}/rows/1`, { headers: { 'x-csrf-token': csrfToken }, data: { excluded: 'true' } });
  expect(invalid.status()).toBe(400);
  for (const role of ['student', 'admin']) {
    expect((await request.post('/api/v1/auth/login', { data: { email: `${role}@examai.local`, password: 'Demo123!' } })).status()).toBe(201);
    expect((await request.get(`/api/v1/imports/${batch.id}`)).status()).toBe(403);
    expect((await request.get('/api/v1/imports/template?format=csv')).status()).toBe(403);
  }
});

test('từ chối CSV giả đuôi hoặc chỉ có tiêu đề trước khi tạo lô', async ({ request }) => {
  const login = await request.post('/api/v1/auth/login', {
    data: { email: 'lecturer@examai.local', password: 'Demo123!' },
  });
  expect(login.status()).toBe(201);
  const { csrfToken, user } = await login.json();
  const where = { ownerId: user.id };
  const previousCount = await prisma.importBatch.count({ where });
  for (const [payload, message] of [
    ['MZgiả đuôi CSV', 'Tệp không đúng định dạng hoặc bị hỏng. Hãy dùng tệp mẫu.'],
    ['question,option_a,option_b,option_c,option_d,correct_answer\n', 'Tệp không có dòng dữ liệu câu hỏi. Hãy dùng tệp mẫu.'],
  ]) {
    const response = await request.post('/api/v1/imports/preview', {
      headers: { 'x-csrf-token': csrfToken },
      multipart: { file: { name: 'cau-hoi.csv', mimeType: 'text/csv', buffer: Buffer.from(payload) } },
    });
    expect(response.status()).toBe(400);
    expect((await response.json()).message).toBe(message);
    expect(await prisma.importBatch.count({ where })).toBe(previousCount);
  }
});

test('xem trước CSV chữ thường, báo cột lạ và chỉ rõ cột phương án thiếu', async ({ request }) => {
  const loginResponse = await request.post('/api/v1/auth/login', {
    data: { email: 'lecturer@examai.local', password: 'Demo123!' },
  });
  expect(loginResponse.status()).toBe(201);
  const { csrfToken } = await loginResponse.json();
  const headers = { 'x-csrf-token': csrfToken };
  const upload = (name: string, mimeType: string, buffer: Buffer) =>
    request.post('/api/v1/imports/preview', { headers, multipart: { file: { name, mimeType, buffer } } });
  const csv = (text: string) => upload('cau-hoi.csv', 'text/csv', Buffer.from(text));
  const columnNames = 'question,option_a,option_b,option_c,option_d,correct_answer,difficulty';
  const values = 'Số nào là số nguyên tố?,Hai,Bốn,Sáu,Tám,0,EASY';
  const result = await csv(`\uFEFF${columnNames},ghi chú nội bộ\n${values},Bỏ qua`);
  expect(result.status()).toBe(201);
  const preview = await result.json();
  batches.push(preview.id);
  expect(preview).toMatchObject({ total: 1, valid: 1, errors: [] });
  expect(preview.rows[0].data.options[0]).toMatchObject({ content: 'Hai', isCorrect: true });
  expect(preview.rows[0].raw.option_a).toBe('Hai');
  expect(preview.hints).toContainEqual({
    code: 'UNKNOWN_COLUMNS',
    message: 'Không nhận diện được cột “ghi chú nội bộ”. Các cột này sẽ được bỏ qua.',
  });
  const reopened = await request.get(`/api/v1/imports/${preview.id}`);
  expect((await reopened.json()).hints).toContainEqual(expect.objectContaining({ code: 'UNKNOWN_COLUMNS' }));

  const incomplete = await csv('question,option_a,option_b,correct_answer\nSố nào là số chẵn?,Hai,Ba,0');
  expect(incomplete.status()).toBe(400);
  expect((await incomplete.json()).message).toBe('Thiếu cột phương án option_C, option_D. Hãy thêm các cột còn thiếu hoặc dùng tệp mẫu.');

  for (const format of ['csv', 'xlsx', 'docx']) {
    const template = await request.get(`/api/v1/imports/template?format=${format}`);
    expect(template.status()).toBe(200);
    const response = await upload(`mau.${format}`, template.headers()['content-type'], await template.body());
    expect(response.status()).toBe(201);
    const sample = await response.json();
    batches.push(sample.id);
    const sampleCount = format === 'docx' ? 3 : 1;
    expect(sample).toMatchObject({ total: sampleCount, valid: sampleCount, errors: [] });
  }
});
