import { test, expect } from '@playwright/test';
import { PrismaClient } from '@prisma/client';
import { hash } from 'argon2';

test('student preflight, save, reload, submit and publication against the test database', async ({ page }) => {
  const prisma = new PrismaClient();
  const suffix = Date.now().toString();
  let studentId = ''; let lecturerId = ''; let subjectId = ''; let questionId = ''; let examId = '';
  try {
    const passwordHash = await hash('Acceptance123!');
    const lecturer = await prisma.user.create({ data: { email: `flow-lecturer-${suffix}@test.local`, displayName: 'Giảng viên kiểm thử', role: 'LECTURER', passwordHash } });
    lecturerId = lecturer.id;
    const student = await prisma.user.create({ data: { email: `flow-student-${suffix}@test.local`, displayName: 'Sinh viên kiểm thử', role: 'STUDENT', passwordHash } });
    studentId = student.id;
    const subject = await prisma.subject.create({ data: { code: `FLOW-${suffix}`, name: 'Môn kiểm thử' } });
    subjectId = subject.id;
    const question = await prisma.question.create({ data: { ownerId: lecturerId, subjectId, content: 'Câu hỏi kiểm thử', source: 'student-flow-test', status: 'APPROVED', difficulty: 'EASY', options: { create: [{ position: 0, content: 'Lựa chọn đúng', isCorrect: true }, { position: 1, content: 'Lựa chọn sai', isCorrect: false }, { position: 2, content: 'Lựa chọn khác', isCorrect: false }, { position: 3, content: 'Lựa chọn cuối', isCorrect: false }] } } });
    questionId = question.id;
    const exam = await prisma.exam.create({ data: {
      creatorId: lecturerId, subjectId, title: `Kỳ thi kiểm thử ${suffix}`, type: 'CLASS_BASED', mode: 'ASYNCHRONOUS', status: 'PUBLISHED', publishedAt: new Date(),
      opensAt: new Date(Date.now() - 60_000), closesAt: new Date(Date.now() + 7_200_000), durationSeconds: 1_800, maxAttempts: 1, shuffleQuestions: false, shuffleOptions: false,
      // Test này kiểm tra lưu, tải lại, mở tab thứ hai và đồng bộ khi mất mạng. Khóa một tab/thiết bị (mặc định bật) làm tab đầu bị
      // khóa khi mở tab thứ hai nên tắt ở đây; hành vi khóa đã có trong tests/e2e/anti-cheat.spec.ts.
      singleDevice: false,
      candidates: { create: { studentId } },
      questions: { create: { originalQuestionId: questionId, originalQuestionVersion: 1, content: 'Câu hỏi kiểm thử', difficultySnapshot: 'EASY', weight: 1, baseOrder: 0, shuffleOptions: false, source: 'student-flow-test', options: { create: [{ position: 0, content: 'Lựa chọn đúng', isCorrect: true }, { position: 1, content: 'Lựa chọn sai', isCorrect: false }, { position: 2, content: 'Lựa chọn khác', isCorrect: false }, { position: 3, content: 'Lựa chọn cuối', isCorrect: false }] } } },
    } });
    examId = exam.id;

    await page.goto('/');
    await page.getByLabel('Email', { exact: true }).fill(student.email);
    await page.locator('input[name="password"]').fill('Acceptance123!');
    await page.getByRole('button', { name: 'Tiếp tục', exact: true }).click();
    const card = page.locator('.student-exam-card').filter({ hasText: exam.title });
    await expect(card).toBeVisible();
    await page.setViewportSize({ width: 390, height: 844 });
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await expect.poll(() => card.locator('h2').evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
    await page.waitForTimeout(300);
    await page.screenshot({ path: 'test-results/screenshots/student-exam-list-mobile-runtime.png', fullPage: true });
    await page.setViewportSize({ width: 1440, height: 1000 });
    await card.getByRole('button', { name: 'Xem thông tin' }).click();
    await expect(page.getByText('Xem trang này chưa bắt đầu tính giờ.')).toBeVisible();
    await page.screenshot({ path: 'test-results/screenshots/student-preflight-runtime.png', fullPage: true });
    expect(await prisma.attempt.count({ where: { examId } })).toBe(0);
    await page.getByRole('checkbox', { name: /Tôi đã đọc hướng dẫn/ }).check();
    await page.getByRole('button', { name: 'Bắt đầu làm bài' }).click();
    await expect(page.locator('.question-stage')).toBeVisible();
    await page.screenshot({ path: 'test-results/screenshots/student-attempt-runtime.png', fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: 'test-results/screenshots/student-attempt-mobile-runtime.png', fullPage: true });
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.locator('.answer-option').first().click();
    await expect(page.getByText(/Đã lưu lúc/)).toBeVisible();
    await page.reload();
    await expect(page.locator('.answer-option').first()).toHaveClass(/selected/);
    const secondTab = await page.context().newPage();
    await secondTab.goto(page.url());
    await expect(secondTab.locator('.answer-option').first()).toHaveClass(/selected/);
    await secondTab.close();
    await page.context().setOffline(true);
    await page.locator('.answer-option').nth(1).click();
    await page.waitForTimeout(500);
    await page.context().setOffline(false);
    await expect.poll(async () => (await prisma.attemptAnswer.findFirst({ where: { attemptQuestion: { attempt: { examId } } }, select: { revision: true } }))?.revision, { timeout: 15_000 }).toBeGreaterThan(1);
    await page.reload();
    await expect(page.locator('.answer-option').nth(1)).toHaveClass(/selected/);
    await page.locator('.navigator').getByRole('button', { name: 'Nộp bài' }).click();
    await page.getByRole('button', { name: 'Xác nhận nộp bài' }).click();
    await expect(page.getByText('Bài làm đã được ghi nhận.')).toBeVisible();
    await expect(page.getByText('Điểm và đáp án sẽ xuất hiện sau khi giảng viên công bố kết quả.')).toBeVisible();
    await prisma.exam.update({ where: { id: examId }, data: { resultsPublishedAt: new Date(), showScore: false, showAnswers: true, showExplanations: false } });
    await page.reload();
    await expect(page.getByText('Kỳ thi này không cho phép xem điểm.')).toBeVisible();
    await expect(page.locator('.published-score')).toHaveCount(0);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: 'test-results/screenshots/student-result-mobile-runtime.png', fullPage: true });
  } finally {
    if (examId) {
      await prisma.proctoringEvent.deleteMany({ where: { attempt: { examId } } });
      await prisma.attemptAnswer.deleteMany({ where: { attemptQuestion: { attempt: { examId } } } });
      await prisma.attemptOptionOrder.deleteMany({ where: { attemptQuestion: { attempt: { examId } } } });
      await prisma.attemptQuestion.deleteMany({ where: { attempt: { examId } } });
      await prisma.attempt.deleteMany({ where: { examId } });
      await prisma.examCandidate.deleteMany({ where: { examId } });
      await prisma.examQuestionOption.deleteMany({ where: { examQuestion: { examId } } });
      await prisma.examQuestion.deleteMany({ where: { examId } });
      await prisma.exam.delete({ where: { id: examId } });
    }
    if (questionId) { await prisma.questionOption.deleteMany({ where: { questionId } }); await prisma.question.delete({ where: { id: questionId } }); }
    if (subjectId) await prisma.subject.delete({ where: { id: subjectId } });
    if (studentId) await prisma.user.delete({ where: { id: studentId } });
    if (lecturerId) await prisma.user.delete({ where: { id: lecturerId } });
    await prisma.$disconnect();
  }
});
