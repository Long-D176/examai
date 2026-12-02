import { expect, test } from '@playwright/test';
import { PrismaClient } from '@prisma/client';
import { login, openStudentExam } from './helpers';

test('giảng viên lưu số câu mỗi đề, công bố tập đề và thí sinh làm đề ngẫu nhiên', async ({ page }) => {
  const db = new PrismaClient();
  const title = `Thi theo tập đề ${Date.now()}`;
  let examId = '';
  const questionIds: string[] = [];
  try {
    const section = await db.courseSection.findUniqueOrThrow({ where: { code: 'DEMO-CS-01' } });
    const options = ['Một', 'Hai', 'Ba', 'Bốn'].map((content, position) => ({ content, position, isCorrect: position === 0 }));
    for (const content of ['1+2 = ?', '3*4 = ?', '7-2 = ?']) {
      const question = await db.question.create({ data: {
        ownerId: section.lecturerId, subjectId: section.subjectId, content, difficulty: 'EASY',
        status: 'APPROVED', source: title, options: { create: options },
      } });
      questionIds.push(question.id);
    }
    await login(page, 'lecturer@examai.local');
    const csrf = (await page.context().cookies()).find(({ name }) => name.endsWith('examai_csrf'))!.value;
    const headers = { 'x-csrf-token': csrf };
    const response = await page.request.post('/api/v1/exams', { headers, data: {
      title, subjectId: section.subjectId, semesterId: section.semesterId, type: 'CLASS_BASED', mode: 'ASYNCHRONOUS',
      opensAt: new Date(Date.now() - 60_000).toISOString(), closesAt: new Date(Date.now() + 7_200_000).toISOString(),
      durationSeconds: 3600, maxAttempts: 1,
    } });
    expect(response.status()).toBe(201);
    const exam = await response.json() as { id: string; updatedAt: string };
    examId = exam.id;
    const scope = await page.request.put(`/api/v1/exams/${examId}/scope`, { headers, data: { sectionIds: [section.id], expectedUpdatedAt: exam.updatedAt } });
    expect(scope.ok()).toBe(true);
    const paper = await page.request.put(`/api/v1/exams/${examId}/questions`, { headers, data: {
      expectedUpdatedAt: (await scope.json()).updatedAt, questions: questionIds.map((questionId) => ({ questionId, weight: 1 })),
    } });
    expect(paper.ok()).toBe(true);
    await db.exam.update({ where: { id: examId }, data: { requireFullscreen: false } });
    await page.goto(`/lecturer/exams/${examId}?step=3`);
    await page.getByRole('tab', { name: 'Chọn thủ công' }).click();
    await page.getByLabel('Số câu mỗi đề', { exact: true }).fill('2');
    await page.getByRole('button', { name: 'Lưu số câu mỗi đề' }).click();
    await expect(page.getByText('Đã lưu số câu mỗi đề.')).toBeVisible();
    await page.getByRole('tab', { name: 'Chọn tự động' }).click();
    await expect(page.getByText(/Tập đề 3 câu · mỗi thí sinh nhận 2 câu/)).toBeVisible();
    await page.getByRole('button', { name: 'Kiểm tra', exact: true }).last().click();
    await page.getByRole('button', { name: 'Công bố kỳ thi', exact: true }).click();
    await page.getByRole('button', { name: 'Xác nhận công bố' }).click();
    const confirm = page.getByRole('button', { name: 'Vẫn công bố', exact: true });
    await expect(confirm.or(page.getByText('Đã công bố kỳ thi và chốt danh sách dự thi.'))).toBeVisible();
    if (await confirm.isVisible()) await confirm.click();
    await expect.poll(async () => (await db.exam.findUniqueOrThrow({ where: { id: examId } })).status).toBe('PUBLISHED');
    await login(page, 'student@examai.local');
    await openStudentExam(page, title);
    await expect(page.locator('.attempt-header')).toContainText('2 câu hỏi');
    await page.locator('.answer-option').first().click();
    await expect(page.getByText(/Đã lưu lúc/)).toBeVisible();
    await page.reload();
    await expect(page.locator('.attempt-header')).toContainText('2 câu hỏi');
    await page.locator('.navigator').getByRole('button', { name: 'Nộp bài' }).click();
    await page.getByRole('button', { name: 'Xác nhận nộp bài' }).click();
    await expect(page.getByText('Bài làm đã được ghi nhận.')).toBeVisible();
  } finally {
    if (examId) {
      const attempt = { examId };
      await db.attemptAnswerLog.deleteMany({ where: { attempt } });
      await db.proctoringEvent.deleteMany({ where: { attempt } });
      await db.attemptAnswer.deleteMany({ where: { attemptQuestion: { attempt } } });
      await db.attemptOptionOrder.deleteMany({ where: { attemptQuestion: { attempt } } });
      await db.attemptQuestion.deleteMany({ where: { attempt } });
      await db.attempt.deleteMany({ where: attempt });
      await db.candidateEnrollmentSource.deleteMany({ where: { candidate: { examId } } });
      await db.examCandidate.deleteMany({ where: { examId } });
      await db.examQuestionOption.deleteMany({ where: { examQuestion: { examId } } });
      await db.examQuestion.deleteMany({ where: { examId } });
      await db.exam.deleteMany({ where: { id: examId } });
    }
    await db.questionOption.deleteMany({ where: { questionId: { in: questionIds } } });
    await db.question.deleteMany({ where: { id: { in: questionIds } } });
    await db.$disconnect();
  }
});
