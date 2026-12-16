import { test, expect } from '@playwright/test';
import { activateCreatedUser } from '../first-password';
import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { authenticate, login, prefix, password, userPassword } from './helpers';
import { assertTestDatabase } from './safety';
import { createStoryExam } from './story';
import { stopWorker, startWorker } from './worker-control';
import { writeFileSync } from 'node:fs';

test('S09 save chờ khóa qua hạn bị từ chối và finalize không rollback', async ({ request }) => {
  const exam = await createStoryExam(request, 'QA100 S09 khóa qua hạn');
  const student = await authenticate(request, 'student');
  const response = await request.post(`${prefix}/exams/${exam.id}/attempts`, { headers: student.headers });
  expect(response.status()).toBe(201);
  const attempt = await response.json();
  const q = attempt.questions[0];
  const db = new PrismaClient();
  stopWorker();
  try {
    assertTestDatabase();
    await db.attempt.update({ where: { id: attempt.attempt_id }, data: { deadlineAt: new Date(Date.now() + 3500) } });
    let pending!: ReturnType<typeof request.put>;
    await db.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM "Attempt" WHERE id = ${attempt.attempt_id}::uuid FOR UPDATE`;
      pending = request.put(`${prefix}/attempts/${attempt.attempt_id}/answers/${q.attempt_question_id}`, {
        headers: student.headers, data: { revision: 1, flagged: true, selected_option_id: q.options[0].id },
      });
      await expect.poll(async () => {
        const rows = await db.$queryRaw<{ count: bigint }[]>`SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND query LIKE '%FOR UPDATE%'`;
        return Number(rows[0].count);
      }, { timeout: 2000 }).toBeGreaterThan(0);
      await new Promise(resolve => setTimeout(resolve, 3600));
    });
    expect((await pending).status()).toBe(409);
    const finalized = await db.attempt.findUniqueOrThrow({ where: { id: attempt.attempt_id } });
    expect(finalized.status).toBe('AUTO_SUBMITTED');
    expect(finalized.submittedAt).not.toBeNull();
    expect(finalized.score?.toString()).toBe('0');
    const answer = await db.attemptAnswer.findUniqueOrThrow({ where: { attemptQuestionId: q.attempt_question_id } });
    expect(answer.revision).toBe(0); expect(answer.selectedExamOptionId).toBeNull(); expect(answer.flagged).toBe(false);
    expect((await request.put(`${prefix}/attempts/${attempt.attempt_id}/answers/${q.attempt_question_id}`, {
      headers: student.headers, data: { revision: 1, flagged: true, selected_option_id: q.options[0].id },
    })).status()).toBe(409);
    writeFileSync('docs/qa100/evidence/s09-lock.json', JSON.stringify({ lockWaitObserved: true, response: 409, status: finalized.status, revision: answer.revision, finalizedPersisted: true }));
  } finally { await db.$disconnect(); await startWorker(); }
});

test('S10 worker tự chốt sau 60 giây thật và khôi phục bài quá hạn sau restart', async ({ request }) => {
  // Two real minimum-duration attempts overlap: one expires online; the second expires during outage.
  test.setTimeout(95_000);
  const db = new PrismaClient();
  let stopped = false;
  try {
    const one = await createStoryExam(request, 'QA100 S10 worker online', 1, [1, 2, 3], { durationSeconds: 60 });
    const two = await createStoryExam(request, 'QA100 S10 worker restart', 1, [1, 2, 3], { durationSeconds: 60 });
    const student = await authenticate(request, 'student');
    const firstResponse = await request.post(`${prefix}/exams/${one.id}/attempts`, { headers: student.headers });
    expect(firstResponse.status()).toBe(201); const first = await firstResponse.json();
    await new Promise(resolve => setTimeout(resolve, 8000));
    const secondResponse = await request.post(`${prefix}/exams/${two.id}/attempts`, { headers: student.headers });
    expect(secondResponse.status()).toBe(201); const second = await secondResponse.json();
    await expect.poll(async () => (await db.attempt.findUniqueOrThrow({ where: { id: first.attempt_id } })).status,
      { timeout: 58_000, intervals: [500] }).toBe('AUTO_SUBMITTED');
    stopWorker(); stopped = true;
    const before = await db.attempt.findUniqueOrThrow({ where: { id: second.attempt_id } });
    expect(before.status).toBe('IN_PROGRESS');
    await new Promise(resolve => setTimeout(resolve, Math.max(0, before.deadlineAt.getTime() - Date.now()) + 1000));
    expect((await db.attempt.findUniqueOrThrow({ where: { id: second.attempt_id } })).status).toBe('IN_PROGRESS');
    await startWorker(); stopped = false;
    await expect.poll(async () => (await db.attempt.findUniqueOrThrow({ where: { id: second.attempt_id } })).status).toBe('AUTO_SUBMITTED');
    const final = await db.attempt.findUniqueOrThrow({ where: { id: second.attempt_id } });
    expect(final.submittedAt!.getTime()).toBeGreaterThanOrEqual(final.deadlineAt.getTime());
    expect(final.score?.toString()).toBe('0');
    writeFileSync('docs/qa100/evidence/s10-worker.json', JSON.stringify({ durationSeconds: 60, realClock: true, onlineFinalized: true, overdueWhileStopped: true, restartedFinalized: true }));
  } finally { await db.$disconnect(); if (stopped) await startWorker(); }
});

async function demoExam() {
  assertTestDatabase(); const db = new PrismaClient();
  try { return await db.exam.findFirstOrThrow({ where: { title: 'Bài kiểm tra Demo' } }); }
  finally { await db.$disconnect(); }
}

test('S11 ASYNC lượt hai, hết lượt và cửa sổ không còn đủ thời lượng', async ({ request }) => {
  const exam = await createStoryExam(request, 'QA100 S11 hai lượt', 2);
  const student = await authenticate(request, 'student');
  const ids: string[] = [];
  for (const number of [1, 2]) {
    const start = await request.post(`${prefix}/exams/${exam.id}/attempts`, { headers: student.headers });
    expect(start.status()).toBe(201); const attempt = await start.json(); ids.push(attempt.attempt_id);
    expect((await request.post(`${prefix}/attempts/${attempt.attempt_id}/submit`, { headers: student.headers })).status()).toBe(201);
    const db = new PrismaClient();
    try { expect((await db.attempt.findUniqueOrThrow({ where: { id: attempt.attempt_id } })).attemptNumber).toBe(number); }
    finally { await db.$disconnect(); }
  }
  expect(new Set(ids).size).toBe(2);
  expect((await request.post(`${prefix}/exams/${exam.id}/attempts`, { headers: student.headers })).status()).toBe(403);
  const late = await createStoryExam(request, 'QA100 S11 quá hạn bắt đầu', 1, [1, 2, 3], { durationSeconds: 60, closesAt: new Date(Date.now() + 30000).toISOString() });
  const lateStudent = await authenticate(request, 'student');
  const denied = await request.post(`${prefix}/exams/${late.id}/attempts`, { headers: lateStudent.headers });
  expect(denied.status()).toBe(403); expect((await denied.json()).message).toContain('đủ thời lượng');
});

test('S02 bắt đầu đồng thời hai lần chỉ tạo một lượt', async ({ request }) => {
  const student = await authenticate(request, 'student');
  const exam = await demoExam();
  const responses = await Promise.all([1, 2].map(() => request.post(`${prefix}/exams/${exam.id}/attempts`, { headers: student.headers })));
  expect(responses.map(response => response.status())).toEqual([201, 201]);
  const bodies = await Promise.all(responses.map(response => response.json()));
  expect(bodies[0].attempt_id).toBe(bodies[1].attempt_id);
  const db = new PrismaClient();
  try { expect(await db.attempt.count({ where: { examId: exam.id, studentId: student.user.id } })).toBe(1); }
  finally { await db.$disconnect(); }
});

test('S03 thứ tự câu và phương án giữ nguyên sau refresh và đăng nhập lại', async ({ page }) => {
  const exam = await createStoryExam(page.request, 'QA100 S03 nhiều câu');
  await login(page, 'student@examai.local');
  const csrf = (await page.context().cookies()).find(cookie => cookie.name === 'examai_csrf')!.value;
  const started = await page.request.post(`${prefix}/exams/${exam.id}/attempts`, { headers: { 'x-csrf-token': csrf } });
  expect(started.status()).toBe(201);
  const attempt = await started.json();
  expect(attempt.questions).toHaveLength(3);
  const url = `/student/attempts/${attempt.attempt_id}`;
  const order = (body: typeof attempt) => body.questions.map((q: { attempt_question_id: string; options: { id: string }[] }) => [q.attempt_question_id, ...q.options.map(o => o.id)]);
  await page.goto(url);
  await expect(page.locator('.answer-option')).toHaveCount(4);
  const displayed = await page.locator('.answer-option').allTextContents();
  await page.reload();
  await expect(page.locator('.answer-option')).toHaveCount(4);
  expect(await page.locator('.answer-option').allTextContents()).toEqual(displayed);
  expect(order(await (await page.request.get(`${prefix}/attempts/${attempt.attempt_id}`)).json())).toEqual(order(attempt));
  expect((await page.request.post(`${prefix}/auth/logout`, { headers: { 'x-csrf-token': csrf } })).status()).toBe(201);
  // Keep the device cookie across logout, as the browser does on the same computer.
  await authenticate(page.request, 'student');
  await page.goto(url);
  await expect(page.locator('.answer-option')).toHaveCount(4);
  expect(await page.locator('.answer-option').allTextContents()).toEqual(displayed);
  expect(order(await (await page.request.get(`${prefix}/attempts/${attempt.attempt_id}`)).json())).toEqual(order(attempt));
});

test('S12 sinh viên khác không đọc ghi hoặc nộp lượt thi của chủ sở hữu', async ({ request, playwright }) => {
  const exam = await createStoryExam(request, 'QA100 S12 quyền truy cập');
  const owner = await authenticate(request, 'student');
  const started = await request.post(`${prefix}/exams/${exam.id}/attempts`, { headers: owner.headers });
  expect(started.status()).toBe(201);
  const attempt = await started.json();
  const admin = await authenticate(request);
  const email = `qa100-idor-${randomUUID()}@test.local`;
  expect((await request.post(`${prefix}/users`, { headers: admin.headers, data: { email, password: `${password}Initial`, displayName: 'Sinh viên kiểm tra quyền', role: 'STUDENT' } })).status()).toBe(201);
  const other = await playwright.request.newContext({ baseURL: 'http://127.0.0.1:5180' });
  try {
    await activateCreatedUser(other, email, `${password}Initial`, userPassword);
    const auth = await other.post(`${prefix}/auth/login`, { data: { email, password: userPassword } });
    expect(auth.status()).toBe(201);
    const headers = { 'x-csrf-token': (await auth.json()).csrfToken };
    for (const suffix of ['', '/result']) expect((await other.get(`${prefix}/attempts/${attempt.attempt_id}${suffix}`)).status()).toBe(404);
    expect((await other.put(`${prefix}/attempts/${attempt.attempt_id}/answers/${attempt.questions[0].attempt_question_id}`, { headers, data: { revision: 1, flagged: false, selected_option_id: null } })).status()).toBe(404);
    expect((await other.post(`${prefix}/attempts/${attempt.attempt_id}/submit`, { headers })).status()).toBe(404);
  } finally { await other.dispose(); }
});
