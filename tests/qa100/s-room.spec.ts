import { test, expect, type Page } from '@playwright/test';
import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { createStoryExam } from './story';
import { login, prefix } from './helpers';
import { assertTestDatabase } from './safety';

async function openRoom(page: Page, label: string) {
  const exam = await createStoryExam(page.request, `QA100 ${label}`);
  await login(page, 'student@examai.local');
  const headers = { 'x-csrf-token': (await page.context().cookies()).find(c => c.name === 'examai_csrf')!.value };
  const response = await page.request.post(`${prefix}/exams/${exam.id}/attempts`, { headers });
  expect(response.status()).toBe(201);
  const attempt = await response.json();
  await page.goto(`/student/attempts/${attempt.attempt_id}`);
  await expect(page.locator('.answer-option')).toHaveCount(4);
  // Kỳ thi một thiết bị: request trực tiếp phải mang x-exam-client của tab đang giữ bài (thiếu header bị coi là thiết bị khác).
  // Tab giữ mã trong bộ nhớ; server lưu vào Attempt.clientInstanceId sau heartbeat đầu tiên.
  assertTestDatabase(); const db = new PrismaClient(); let client = '';
  try {
    await expect.poll(async () => (client = (await db.attempt.findUniqueOrThrow({ where: { id: attempt.attempt_id }, select: { clientInstanceId: true } })).clientInstanceId ?? '')).not.toBe('');
  } finally { await db.$disconnect(); }
  return { exam, attempt, headers: { ...headers, 'x-exam-client': client } };
}

test('S04 chọn đổi bỏ chọn, đánh dấu, điều hướng và bàn phím', async ({ page }) => {
  const { attempt } = await openRoom(page, 'S04');
  const options = page.getByRole('radio');
  await page.locator('.answer-option').nth(0).click();
  await expect(options.nth(0)).toBeChecked();
  await expect(page.locator('.save-indicator')).toContainText('Đã lưu lúc');
  await options.nth(1).focus(); await page.keyboard.press('Space');
  await expect(options.nth(1)).toBeChecked();
  await page.getByRole('button', { name: 'Bỏ chọn đáp án', exact: true }).click();
  await expect(page.locator('.answer-option.selected')).toHaveCount(0);
  await page.getByRole('button', { name: 'Xem lại sau', exact: true }).click();
  await expect(page.locator('.number-grid button').nth(0)).toHaveClass(/flagged/);
  await page.getByRole('button', { name: 'Câu tiếp', exact: true }).focus(); await page.keyboard.press('Enter');
  await expect(page.locator('.question-counter')).toContainText('Câu 2 / 3');
  await page.locator('.number-grid button').nth(2).click();
  await expect(page.locator('.question-counter')).toContainText('Câu 3 / 3');
  await page.locator('.number-grid button').nth(0).click();
  await expect.poll(async () => {
    const body = await (await page.request.get(`${prefix}/attempts/${attempt.attempt_id}`)).json();
    return { selected: body.questions[0].selected_option_id, flagged: body.questions[0].flagged };
  }).toEqual({ selected: null, flagged: true });
});

test('S05 mất mạng thật tự gửi lại và revision cũ không ghi đè', async ({ page, context }) => {
  const { attempt, headers } = await openRoom(page, 'S05');
  const q = attempt.questions[0];
  await context.setOffline(true);
  await page.locator('.answer-option').nth(0).click();
  await expect(page.getByText('Còn đáp án chưa lưu.', { exact: false })).toBeVisible();
  await page.locator('.answer-option').nth(2).click();
  await context.setOffline(false);
  await expect(page.locator('.save-indicator')).toContainText('Đã lưu lúc');
  assertTestDatabase(); const db = new PrismaClient();
  try {
    await expect.poll(async () => (await db.attemptAnswer.findUniqueOrThrow({ where: { attemptQuestionId: q.attempt_question_id } })).selectedExamOptionId).toBe(q.options[2].id);
  } finally { await db.$disconnect(); }
  const current = (await (await page.request.get(`${prefix}/attempts/${attempt.attempt_id}`)).json()).questions[0];
  const url = `${prefix}/attempts/${attempt.attempt_id}/answers/${q.attempt_question_id}`;
  expect((await page.request.put(url, { headers, data: { revision: current.revision + 1, flagged: true, selected_option_id: q.options[3].id } })).status()).toBe(200);
  expect((await page.request.put(url, { headers, data: { revision: current.revision, flagged: false, selected_option_id: q.options[0].id } })).status()).toBe(409);
  const latest = (await (await page.request.get(`${prefix}/attempts/${attempt.attempt_id}`)).json()).questions[0];
  expect(latest.selected_option_id).toBe(q.options[3].id); expect(latest.flagged).toBe(true);
});

test('S06 phương án câu khác và ID giả đều bị từ chối', async ({ page }) => {
  const { attempt, headers } = await openRoom(page, 'S06');
  for (const option of [attempt.questions[1].options[0].id, randomUUID()]) {
    expect((await page.request.put(`${prefix}/attempts/${attempt.attempt_id}/answers/${attempt.questions[0].attempt_question_id}`, {
      headers, data: { revision: 1, flagged: false, selected_option_id: option },
    })).status()).toBe(400);
  }
  const body = await (await page.request.get(`${prefix}/attempts/${attempt.attempt_id}`)).json();
  expect(body.questions[0].revision).toBe(0); expect(body.questions[0].selected_option_id).toBeNull();
});

test('S07 quét JSON toàn luồng thí sinh không rò đáp án lời giải context seed', async ({ page }) => {
  await createStoryExam(page.request, 'QA100 S07');
  const violations: string[] = [];
  let scanned = 0;
  const pending: Promise<void>[] = [];
  function scan(value: unknown, path = '$') {
    if (typeof value === 'string' && /QA100-private-(explanation|context)/.test(value)) violations.push(`${path}: private marker`);
    if (!value || typeof value !== 'object') return;
    for (const [key, child] of Object.entries(value)) {
      if (/^(correct_?option_?id|correct_?answer|answer_?key|is_?correct|explanation|context|seed|shuffle_?seed)$/i.test(key)) violations.push(`${path}.${key}`);
      scan(child, `${path}.${key}`);
    }
  }
  // Start before login: includes all browser JSON requests throughout the student session.
  page.on('response', response => {
    if (response.url().includes('/api/') && response.headers()['content-type']?.includes('json')) {
      pending.push(response.json().then(body => { scanned++; scan(body); }).catch(() => { violations.push('unreadable JSON'); }));
    }
  });
  await login(page, 'student@examai.local');
  await page.getByRole('textbox', { name: 'Tìm kỳ thi', exact: true }).fill('QA100 S07');
  const card = page.locator('.student-exam-card').filter({ hasText: 'QA100 S07' });
  await card.getByRole('button', { name: 'Xem thông tin' }).click();
  await page.getByRole('checkbox', { name: /Tôi đã đọc hướng dẫn/ }).check();
  await page.getByRole('button', { name: 'Bắt đầu làm bài' }).click();
  await page.locator('.answer-option').nth(0).click();
  await expect(page.locator('.save-indicator')).toContainText('Đã lưu lúc');
  const id = page.url().split('/').pop();
  for (const path of [`/attempts/${id}`, `/attempts/${id}/result`, '/my/exams', '/my/course-sections']) {
    const response = await page.request.get(`${prefix}${path}`);
    expect(response.status()).toBe(200); scanned++; scan(await response.json());
  }
  await page.locator('.navigator').getByRole('button', { name: 'Nộp bài' }).click();
  await page.getByRole('button', { name: 'Xác nhận nộp bài', exact: true }).click();
  await expect(page.getByText('Bài làm đã được ghi nhận.')).toBeVisible();
  await Promise.all(pending);
  expect(scanned).toBeGreaterThan(8); expect(violations).toEqual([]);
});

test('S08 xác nhận nộp và nộp lặp không đổi điểm', async ({ page }) => {
  const { attempt, headers } = await openRoom(page, 'S08');
  await page.locator('.answer-option').nth(0).click();
  await page.locator('.navigator').getByRole('button', { name: 'Nộp bài' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.getByRole('button', { name: 'Tiếp tục làm bài', exact: true }).click();
  expect((await (await page.request.get(`${prefix}/attempts/${attempt.attempt_id}`)).json()).status).toBe('IN_PROGRESS');
  await page.locator('.navigator').getByRole('button', { name: 'Nộp bài' }).click();
  await page.getByRole('button', { name: 'Xác nhận nộp bài', exact: true }).click();
  await expect(page.getByText('Bài làm đã được ghi nhận.')).toBeVisible();
  const db = new PrismaClient();
  try {
    const before = await db.attempt.findUniqueOrThrow({ where: { id: attempt.attempt_id } });
    expect((await page.request.post(`${prefix}/attempts/${attempt.attempt_id}/submit`, { headers })).status()).toBe(201);
    const after = await db.attempt.findUniqueOrThrow({ where: { id: attempt.attempt_id } });
    expect(after.score?.toString()).toBe(before.score?.toString()); expect(after.submittedAt).toEqual(before.submittedAt);
  } finally { await db.$disconnect(); }
});
