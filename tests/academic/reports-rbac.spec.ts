import { expect, request, test, type APIRequestContext } from '@playwright/test';
import { PrismaClient } from '@prisma/client';
import { hash } from 'argon2';

test('admin reports all exams while lecturer and student remain scoped', async ({ page }) => {
  const prisma = new PrismaClient();
  const stamp = Date.now().toString();
  const password = 'Fixture123!';
  const contexts: APIRequestContext[] = [];
  try {
    const passwordHash = await hash(password);
    const [admin, owner, outsider, student] = await Promise.all([
      prisma.user.create({ data: { email: `report-admin-${stamp}@test.local`, displayName: 'Admin', role: 'TECHNICIAN', passwordHash } }),
      prisma.user.create({ data: { email: `report-owner-${stamp}@test.local`, displayName: 'Owner', role: 'LECTURER', passwordHash } }),
      prisma.user.create({ data: { email: `report-other-${stamp}@test.local`, displayName: 'Other', role: 'LECTURER', passwordHash } }),
      prisma.user.create({ data: { email: `report-student-${stamp}@test.local`, displayName: 'Student', role: 'STUDENT', passwordHash } }),
    ]);
    const subject = await prisma.subject.create({ data: { code: `R-${stamp}`, name: 'Report subject' } });
    const semester = await prisma.semester.create({ data: { code: `R-${stamp}`, name: 'Report semester', academicYear: '2026-2027', startsAt: new Date('2026-08-01'), endsAt: new Date('2026-12-31') } });
    const exam = await prisma.exam.create({ data: { creatorId: owner.id, subjectId: subject.id, semesterId: semester.id, type: 'CLASS_BASED', status: 'CLOSED', title: `Report fixture ${stamp}`, opensAt: new Date(Date.now() - 7200000), closesAt: new Date(Date.now() - 3600000), durationSeconds: 3600 } });
    const original = await prisma.question.create({ data: { ownerId: owner.id, subjectId: subject.id, content: 'Câu thống kê fixture?', difficulty: 'EASY', status: 'APPROVED', source: `report-fixture-${stamp}`, options: { create: [{ content: 'Đúng', position: 0, isCorrect: true }, { content: 'Sai 1', position: 1 }, { content: 'Sai 2', position: 2 }, { content: 'Sai 3', position: 3 }] } } });
    const snapshot = await prisma.examQuestion.create({ data: { examId: exam.id, originalQuestionId: original.id, originalQuestionVersion: 1, content: original.content, difficultySnapshot: 'EASY', weight: 1, baseOrder: 0, shuffleOptions: true, source: original.source, options: { create: [{ content: 'Đúng', position: 0, isCorrect: true }, { content: 'Sai', position: 1, isCorrect: false }] } }, include: { options: true } });
    const attempt = await prisma.attempt.create({ data: { examId: exam.id, studentId: student.id, status: 'SUBMITTED', deadlineAt: new Date(), submittedAt: new Date(), score: 8 } });
    await prisma.attemptQuestion.create({ data: { attemptId: attempt.id, examQuestionId: snapshot.id, displayOrder: 0, timeSpentSeconds: 1, answer: { create: { selectedExamOptionId: snapshot.options.find((option) => option.isCorrect)!.id } } } });
    async function session(email: string) {
      const context = await request.newContext({ baseURL: 'http://127.0.0.1:3001/api/v1/' });
      contexts.push(context);
      const response = await context.post('auth/login', { data: { email, password } });
      expect(response.status()).toBe(201);
      return context;
    }
    const [a, l, s, lecturer] = await Promise.all([session(admin.email), session(outsider.email), session(student.email), session(owner.email)]);
    const listed = await a.get(`admin/reports/exams?subjectId=${subject.id}&semesterId=${semester.id}&type=CLASS_BASED&creatorId=${owner.id}&status=CLOSED`);
    expect(listed.status()).toBe(200);
    expect(listed.headers()['cache-control']).toBe('no-store');
    expect(listed.headers().vary).toMatch(/\bCookie\b/i);
    expect((await listed.json()).items.find((item: { id: string }) => item.id === exam.id)).toMatchObject({ submittedCount: 1, scoredCount: 1, averageScore: 8 });
    expect((await a.get('admin/reports/exams?status=INVALID')).status()).toBe(400);
    const statsResponse = await a.get(`exams/${exam.id}/statistics`);
    expect(statsResponse.status()).toBe(200);
    expect((await statsResponse.json()).questionStats[0]).toMatchObject({ analysisStatus: 'INSUFFICIENT_DATA', sampleCount: 1, correctRate: null, discriminationIndex: null });
    expect((await a.get(`exams/${exam.id}/attempts`)).status()).toBe(200);
    expect((await l.get(`exams/${exam.id}/statistics`)).status()).toBe(404);
    expect((await l.get('admin/reports/exams')).status()).toBe(403);
    expect((await s.get('admin/reports/exams')).status()).toBe(403);
    expect((await s.get(`exams/${exam.id}/statistics`)).status()).toBe(403);
    const timingPath = `exams/${exam.id}/question-times`;
    const timing = await a.get(timingPath);
    expect(timing.status()).toBe(200);
    expect(await timing.json()).toMatchObject({ items: [{ questions: [{ content: 'Câu 1', order: 1, timeSpentSeconds: 1 }] }] });
    expect(await timing.text()).not.toContain(original.content);
    expect(await (await lecturer.get(timingPath)).json()).toMatchObject({ items: [{ questions: [{ content: original.content }] }] });
    expect((await l.get(timingPath)).status()).toBe(404);
    const studentResult = await s.get(`attempts/${attempt.id}/result`);
    expect(studentResult.status()).toBe(200);
    expect(await studentResult.json()).not.toHaveProperty('score');
    await page.goto('/');
    await page.getByLabel('Email', { exact: true }).fill(admin.email);
    await page.getByLabel('Mật khẩu', { exact: true }).fill(password);
    await page.getByRole('button', { name: 'Tiếp tục', exact: true }).click();
    await expect(page.locator('.app-shell')).toBeVisible();
    await page.goto('/admin/reports');
    await expect(page.getByRole('heading', { name: 'Báo cáo toàn hệ thống' })).toBeVisible();
    await page.getByLabel('Tìm tên kỳ thi', { exact: true }).fill(exam.title);
    await expect(page.getByRole('status')).toContainText('1 kỳ thi khớp bộ lọc');
    for (const width of [1440, 1024, 768, 390]) {
      await page.setViewportSize({ width, height: 900 });
      for (const theme of ['light', 'dark']) {
        const toggle = page.getByRole('button', { name: theme === 'dark' ? 'Chuyển sang giao diện tối' : 'Chuyển sang giao diện sáng' }).filter({ visible: true });
        // Ngăn kéo đóng ẩn sau khi trượt ra (0,4 s): chờ chỉ còn một nút hiện rồi mới bấm.
        await expect.poll(() => toggle.count()).toBeLessThanOrEqual(1);
        if (await toggle.count()) await toggle.click();
        await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        await page.screenshot({ path: `test-results/reports-overview-${width}-${theme}.png`, fullPage: true });
      }
    }
    await page.getByRole('link', { name: `Xem báo cáo ${exam.title}`, exact: true }).click();
    await expect(page.getByRole('form', { name: 'Bộ lọc báo cáo' })).toHaveCount(0);
    await expect(page.getByText('Danh sách bài làm')).toBeVisible();
    await expect(page.getByText('Chưa đủ dữ liệu (1/10)')).toBeVisible();
    await page.screenshot({ path: 'test-results/admin-reports-all-exams.png', fullPage: true });
    await page.getByRole('link', { name: '← Báo cáo toàn hệ thống', exact: true }).click();
    await expect(page.getByLabel('Tìm tên kỳ thi', { exact: true })).toHaveValue(exam.title);
    await page.goto(`/admin/reports?examId=${exam.id}&status=DRAFT`);
    await expect(page.getByText('Kỳ thi này nằm ngoài bộ lọc hiện tại. Báo cáo vẫn được giữ nguyên.')).toBeVisible();
    await expect(page.getByText('Danh sách bài làm')).toBeVisible();
    await page.goto('/admin/reports?examId=missing');
    await expect(page.getByText('Không tìm thấy kỳ thi trong phạm vi báo cáo')).toBeVisible();
  } finally {
    await Promise.all(contexts.map((context) => context.dispose()));
    await prisma.$disconnect();
  }
});
