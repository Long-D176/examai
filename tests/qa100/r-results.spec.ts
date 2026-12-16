import { chooseSubject } from '../subject-combobox';
import { test, expect } from '@playwright/test';
import { PrismaClient } from '@prisma/client';
import { createStoryExam } from './story';
import { authenticate, login, prefix } from './helpers';
import { readFile } from 'node:fs/promises';

test('R04 giám sát lượt mới nhất và thống kê gộp ID phương án qua hai lượt xáo trộn', async ({ page, request }) => {
  const exam = await createStoryExam(request, 'QA100 R04 thống kê', 2);
  const db = new PrismaClient();
  const snapshot = await db.examQuestion.findFirstOrThrow({ where: { examId: exam.id, baseOrder: 0 }, include: { options: true } });
  const candidates = await db.examCandidate.count({ where: { examId: exam.id, status: 'ELIGIBLE' } });
  await db.$disconnect();
  const option = snapshot.options[0];
  for (let n = 0; n < 2; n++) {
    const student = await authenticate(request, 'student');
    const response = await request.post(`${prefix}/exams/${exam.id}/attempts`, { headers: student.headers });
    expect(response.status()).toBe(201);
    const attempt = await response.json();
    const question = attempt.questions.find((q: { options: { id: string }[] }) => q.options.some(o => o.id === option.id));
    expect(question).toBeTruthy();
    expect((await request.put(`${prefix}/attempts/${attempt.attempt_id}/answers/${question.attempt_question_id}`, { headers: student.headers, data: { revision: 1, flagged: false, selected_option_id: option.id } })).status()).toBe(200);
    await authenticate(request);
    const live = await (await request.get(`${prefix}/admin/exams/${exam.id}/monitoring`)).json();
    expect(live.monitoring).toEqual({ eligible: candidates, notStarted: candidates - 1, inProgress: 1, submitted: 0, overdue: 0 });
    const actor = await authenticate(request, 'student');
    expect((await request.post(`${prefix}/attempts/${attempt.attempt_id}/submit`, { headers: actor.headers })).status()).toBe(201);
  }
  await authenticate(request, 'lecturer');
  const stats = await (await request.get(`${prefix}/exams/${exam.id}/statistics`)).json();
  expect(stats.submitted).toBe(2);
  expect(stats.optionCounts[snapshot.id]).toEqual({ [option.id]: 2 });
  expect(stats.questionStats).toHaveLength(3);
  expect(stats.questionStats.find((q: { questionId: string }) => q.questionId === snapshot.id)).toMatchObject({ answeredCount: 2, encounteredCount: 2 });
  await authenticate(request);
  expect((await (await request.get(`${prefix}/admin/exams/${exam.id}/monitoring`)).json()).monitoring).toEqual({ eligible: candidates, notStarted: candidates - 1, inProgress: 0, submitted: 1, overdue: 0 });
  await login(page, 'admin@examai.local');
  await page.goto('/admin/exams?view=live');
  const card = page.locator('.live-exam-card').filter({ hasText: exam.title });
  await expect(card).toBeVisible();
  await expect(card.locator('.live-progress-legend > div').filter({ hasText: 'Đã nộp' }).locator('dd')).toHaveText('1');
  await page.screenshot({ path: 'test-results/qa100/screenshots/r04-monitoring.png' });
});

test('R06 lịch sử hai lượt xem lại đúng quyền trước và sau công bố', async ({ page, request }) => {
  const exam = await createStoryExam(request, 'QA100 R06 lịch sử', 2);
  const ids: string[] = [];
  const student = await authenticate(request, 'student');
  for (let n = 0; n < 2; n++) {
    const response = await request.post(`${prefix}/exams/${exam.id}/attempts`, { headers: student.headers });
    expect(response.status()).toBe(201);
    const attempt = await response.json(); ids.push(attempt.attempt_id);
    expect((await request.post(`${prefix}/attempts/${attempt.attempt_id}/submit`, { headers: student.headers })).status()).toBe(201);
  }
  await login(page, 'student@examai.local');
  await page.goto('/student/history');
  const rows = page.locator('.data-row').filter({ hasText: exam.title });
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText('Lượt 2');
  await expect(rows.last()).toContainText('Lượt 1');
  await rows.last().getByRole('button', { name: 'Xem lại' }).click();
  await expect(page).toHaveURL(new RegExp(`/student/attempts/${ids[0]}$`));
  await expect(page.getByText('Điểm và đáp án sẽ xuất hiện sau khi giảng viên công bố kết quả.')).toBeVisible();
  const lecturer = await authenticate(request, 'lecturer');
  expect((await request.post(`${prefix}/exams/${exam.id}/lifecycle`, { headers: lecturer.headers, data: { action: 'FORCE', reason: 'Đóng để kiểm lịch sử bài làm' } })).status()).toBe(201);
  expect((await request.post(`${prefix}/exams/${exam.id}/publish-results`, { headers: lecturer.headers, data: { showScore: true, showAnswers: false, showExplanations: false } })).status()).toBe(201);
  await page.reload();
  await expect(page.locator('.published-score')).toContainText('0');
  await expect(page.locator('.review-card, .explanation')).toHaveCount(0);
  const listed = await (await page.request.get(`${prefix}/my/exams/${exam.id}`)).json();
  expect(listed.attempts.map((a: { id: string }) => a.id)).toEqual([...ids].reverse());
  for (const id of ids) {
    const result = await (await page.request.get(`${prefix}/attempts/${id}/result`)).json();
    expect(result.permissions).toEqual({ score: true, answers: false, explanations: false });
    expect(Number(result.score)).toBe(0); expect(result.questions).toBeUndefined();
  }
  await page.screenshot({ path: 'test-results/qa100/screenshots/r06-history-result.png' });
});

test('R05 báo cáo GV theo lớp xuất CSV đủ cột BOM số bài và Admin lọc đúng kỳ', async ({ page, request }) => {
  const exam = await createStoryExam(request, 'QA100 R05 báo cáo CSV');
  const student = await authenticate(request, 'student');
  const started = await request.post(`${prefix}/exams/${exam.id}/attempts`, { headers: student.headers });
  expect(started.status()).toBe(201);
  const attempt = await started.json();
  expect((await request.post(`${prefix}/attempts/${attempt.attempt_id}/submit`, { headers: student.headers })).status()).toBe(201);
  const lecturer = await authenticate(request, 'lecturer');
  expect((await request.post(`${prefix}/exams/${exam.id}/lifecycle`, { headers: lecturer.headers, data: { action: 'FORCE', reason: 'Kết thúc để kiểm báo cáo CSV' } })).status()).toBe(201);
  const db = new PrismaClient();
  const section = await db.courseSection.findUniqueOrThrow({ where: { code: 'DEMO-CS-01' } });
  await db.$disconnect();
  await login(page, 'lecturer@examai.local');
  await page.goto(`/lecturer/reports?sectionId=${section.id}`);
  const closed = page.getByRole('button', { name: /^Đã diễn ra/ });
  await expect(closed).toBeVisible();
  if (await closed.getAttribute('aria-expanded') === 'false') await closed.click();
  const row = page.locator('.report-exam-row').filter({ hasText: exam.title });
  await expect(row).toBeVisible();
  const downloading = page.waitForEvent('download');
  await row.getByRole('button', { name: 'Xuất CSV', exact: true }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toMatch(/^ket-qua_demo-cs-01_qa100-r05-bao-cao-csv_\d{8}\.csv$/);
  const bytes = await readFile((await download.path())!);
  expect([...bytes.subarray(0, 3)]).toEqual([239, 187, 191]);
  const lines = bytes.toString('utf8').slice(1).split('\r\n');
  expect(lines[0]).toBe('"STT","Họ tên","Email","Trạng thái","Điểm","Thời gian làm bài (giây)","Thời gian làm bài","Bắt đầu","Nộp bài"');
  expect(lines).toHaveLength(2);
  expect(lines[1]).toContain('"0.00"');
  await download.saveAs('test-results/qa100/r05-results.csv');
  await row.getByRole('button', { name: 'Xem kết quả', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Danh sách bài làm', exact: true })).toBeVisible();
  await login(page, 'admin@examai.local');
  await page.goto(`/admin/reports`);
  await chooseSubject(page.getByRole('button', { name: 'Môn học', exact: true }), { id: section.subjectId });
  await page.getByRole('combobox', { name: 'Học kỳ' }).selectOption(section.semesterId);
  await page.getByRole('combobox', { name: 'Loại kỳ thi' }).selectOption('CLASS_BASED');
  await page.getByRole('link', { name: `Xem báo cáo ${exam.title}`, exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Danh sách bài làm', exact: true })).toBeVisible();
  const admin = await authenticate(request);
  const report = await (await request.get(`${prefix}/admin/reports/exams?subjectId=${section.subjectId}&semesterId=${section.semesterId}&creatorId=${lecturer.user.id}&type=CLASS_BASED&status=CLOSED`, { headers: admin.headers })).json();
  expect(report.items.some((item: { id: string }) => item.id === exam.id)).toBe(true);
  for (const item of report.items) expect(item).toMatchObject({ subjectId: section.subjectId, semesterId: section.semesterId, creatorId: lecturer.user.id, type: 'CLASS_BASED', status: 'CLOSED' });
  await page.screenshot({ path: 'test-results/qa100/screenshots/r05-admin-report.png' });
});

test('R02 trước công bố mọi endpoint thí sinh và màn hình không trả điểm hay đáp án', async ({ page }) => {
  const exam = await createStoryExam(page.request, 'QA100 R02 chưa công bố');
  await login(page, 'student@examai.local');
  const headers = { 'x-csrf-token': (await page.context().cookies()).find(c => c.name === 'examai_csrf')!.value };
  const start = await page.request.post(`${prefix}/exams/${exam.id}/attempts`, { headers });
  expect(start.status()).toBe(201); const attempt = await start.json();
  const submit = await page.request.post(`${prefix}/attempts/${attempt.attempt_id}/submit`, { headers });
  expect(submit.status()).toBe(201);
  const bodies: unknown[] = [await submit.json()];
  for (const path of ['/my/exams', `/my/exams/${exam.id}`, '/my/course-sections', `/attempts/${attempt.attempt_id}`, `/attempts/${attempt.attempt_id}/result`]) {
    const response = await page.request.get(`${prefix}${path}`);
    expect(response.status()).toBe(200); bodies.push(await response.json());
  }
  function privateKeys(value: unknown): string[] {
    if (!value || typeof value !== 'object') return [];
    return Object.entries(value).flatMap(([key, child]) => [
      ...(/^(score|correct_?count|earned_?weight|raw_?earned_?weight|correct_?option_?id|is_?correct|explanation|context|seed)$/i.test(key) ? [key] : []),
      ...(key === 'permissions' ? (() => {
        // This is the public access-policy object, not a grade. Assert it is fully closed.
        expect(child).toEqual({ score: false, answers: false, explanations: false });
        return [];
      })() : privateKeys(child)),
    ]);
  }
  expect(bodies.flatMap(privateKeys)).toEqual([]);
  await page.goto(`/student/attempts/${attempt.attempt_id}`);
  await expect(page.getByText('Bài làm đã được ghi nhận.')).toBeVisible();
  await expect(page.getByText('Điểm và đáp án sẽ xuất hiện sau khi giảng viên công bố kết quả.')).toBeVisible();
  await expect(page.locator('.published-score, .review-card, .explanation')).toHaveCount(0);
});

test('R01 chấm trọng số khớp tính tay và làm tròn half-up ở biên .005', async ({ request }) => {
  for (const [weights, expected] of [[[1, 2, 3], '1.67'], [[0.5, 0.5, 999], '0.01']] as const) {
    const exam = await createStoryExam(request, `QA100 R01 ${expected}`, 1, [...weights]);
    const student = await authenticate(request, 'student');
    const response = await request.post(`${prefix}/exams/${exam.id}/attempts`, { headers: student.headers });
    expect(response.status()).toBe(201);
    const attempt = await response.json();
    const db = new PrismaClient();
    try {
      const snapshot = await db.examQuestion.findFirstOrThrow({ where: { examId: exam.id, baseOrder: 0 }, include: { options: true } });
      const aq = await db.attemptQuestion.findFirstOrThrow({ where: { attemptId: attempt.attempt_id, examQuestionId: snapshot.id } });
      const option = snapshot.options.find(o => o.isCorrect)!;
      expect((await request.put(`${prefix}/attempts/${attempt.attempt_id}/answers/${aq.id}`, { headers: student.headers,
        data: { revision: 1, flagged: false, selected_option_id: option.id } })).status()).toBe(200);
      expect((await request.post(`${prefix}/attempts/${attempt.attempt_id}/submit`, { headers: student.headers })).status()).toBe(201);
      const stored = await db.attempt.findUniqueOrThrow({ where: { id: attempt.attempt_id } });
      // Tính tay: 10*1/6=1.666...; 10*0.5/1000=.005, mọi trọng số <=1000.
      expect(stored.score?.toFixed(2)).toBe(expected);
    } finally { await db.$disconnect(); }
  }
});

test('R03 bốn tổ hợp quyền công bố chỉ hiện phần được phép qua API và UI', async ({ request, page }) => {
  for (const [index, permissions] of [
    { showScore: false, showAnswers: false, showExplanations: false },
    { showScore: true, showAnswers: false, showExplanations: false },
    { showScore: false, showAnswers: true, showExplanations: false },
    { showScore: true, showAnswers: true, showExplanations: true },
  ].entries()) {
    const exam = await createStoryExam(request, `QA100 R03 ${index}`, 1, [1, 2, 3], {}, undefined, true);
    const student = await authenticate(request, 'student');
    const start = await request.post(`${prefix}/exams/${exam.id}/attempts`, { headers: student.headers });
    expect(start.status()).toBe(201);
    const attempt = await start.json();
    expect((await request.post(`${prefix}/attempts/${attempt.attempt_id}/submit`, { headers: student.headers })).status()).toBe(201);
    const lecturer = await authenticate(request, 'lecturer');
    expect((await request.post(`${prefix}/exams/${exam.id}/lifecycle`, { headers: lecturer.headers, data: { action: 'FORCE', reason: 'Kết thúc bài kiểm thử quyền công bố' } })).status()).toBe(201);
    expect((await request.post(`${prefix}/exams/${exam.id}/publish-results`, { headers: lecturer.headers, data: permissions })).status()).toBe(201);
    await login(page, 'student@examai.local');
    const response = await page.request.get(`${prefix}/attempts/${attempt.attempt_id}/result`);
    expect(response.status()).toBe(200);
    const body = await response.json();
    expect(body.published).toBe(true);
    expect(body.permissions).toEqual({ score: permissions.showScore, answers: permissions.showAnswers, explanations: permissions.showExplanations });
    expect(Object.hasOwn(body, 'score')).toBe(permissions.showScore);
    if (permissions.showAnswers || permissions.showExplanations) {
      expect(body.questions).toHaveLength(3);
      for (const question of body.questions) {
        expect(Object.hasOwn(question, 'options')).toBe(permissions.showAnswers);
        expect(Object.hasOwn(question, 'correct_option_id')).toBe(permissions.showAnswers);
        expect(Object.hasOwn(question, 'is_correct')).toBe(permissions.showAnswers);
        expect(Object.hasOwn(question, 'explanation')).toBe(permissions.showExplanations);
      }
    } else expect(body.questions).toBeUndefined();
    await page.goto(`/student/attempts/${attempt.attempt_id}`);
    await expect(page.getByText('Bài làm đã được ghi nhận.')).toBeVisible();
    await expect(page.locator('.published-score')).toHaveCount(permissions.showScore ? 1 : 0);
    await expect(page.locator('.explanation')).toHaveCount(permissions.showExplanations ? 3 : 0);
    await expect(page.locator('.review-option-text').locator('..').filter({ hasText: 'Đáp án đúng' })).toHaveCount(permissions.showAnswers ? 3 : 0);
  }
});
