import { expect, test } from '@playwright/test';
import { PrismaClient } from '@prisma/client';
import { DEMO_PASSWORD, login, logout, openAccount } from './helpers';
import { verifyExamReports } from './exam-reports-checks';

test.setTimeout(120_000);

test('quản trị viên sửa và khóa/mở khóa tài khoản', async ({ page }) => {
  const prisma = new PrismaClient();
  const email = `account-${Date.now()}@examai.test`;
  const demo = await prisma.user.findUniqueOrThrow({ where: { email: 'student@examai.local' } });
  const account = await prisma.user.create({
    data: { email, displayName: 'Tài khoản kiểm thử', passwordHash: demo.passwordHash, role: 'STUDENT' },
  });
  try {
    await login(page, 'admin@examai.local');
    let item = await openAccount(page, email);
    await page.getByRole('button', { name: 'Sửa hồ sơ' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Họ tên', { exact: true }).fill('Tài khoản đã sửa');
    await dialog.getByRole('button', { name: 'Lưu thay đổi', exact: true }).click();
    await expect(item).toContainText('Tài khoản đã sửa');

    await page.getByRole('tab', { name: 'Bảo mật' }).click();
    await page.locator('.account-security').getByRole('button', { name: 'Khóa tài khoản' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Khóa tài khoản' }).click();
    await expect(item).toContainText('Đã khóa');

    await page.context().clearCookies();
    await page.goto('/');
    await page.getByLabel('Email', { exact: true }).fill(email);
    await page.locator('input[name="password"]').fill(DEMO_PASSWORD);
    await page.getByRole('button', { name: 'Tiếp tục', exact: true }).click();
    await expect(page.getByText('Tài khoản đã bị khóa, hãy liên hệ với đội kỹ thuật')).toBeVisible();

    await login(page, 'admin@examai.local');
    item = await openAccount(page, email);
    await page.getByRole('tab', { name: 'Bảo mật' }).click();
    await page.locator('.account-security').getByRole('button', { name: 'Mở khóa tài khoản' }).click();
    // Danh sách chỉ gắn nhãn tài khoản bị khóa; trạng thái "Hoạt động" hiện ở khung chi tiết.
    await expect(item).not.toContainText('Đã khóa');
    await expect(page.locator('.account-detail-identity .admin-status')).toHaveText('Hoạt động');
    expect((await prisma.user.findUniqueOrThrow({ where: { id: account.id } })).status).toBe('ACTIVE');
  } finally {
    await prisma.session.deleteMany({ where: { userId: account.id } }).catch(() => {});
    await prisma.auditLog.deleteMany({ where: { OR: [{ actorId: account.id }, { entityId: account.id }] } }).catch(() => {});
    await prisma.user.deleteMany({ where: { id: account.id } });
    await prisma.$disconnect();
  }
});

// Cấu hình đề → công bố đề đã có trong tests/academic/exam-wizard.spec.ts. Bài này dựng sẵn một kỳ thi đã công bố
// rồi kiểm tra phần còn lại: ghi thời gian từng câu, báo cáo, công bố kết quả kèm quyền xem và thí sinh xem lại.
test('ghi thời gian từng câu, báo cáo và công bố kết quả', async ({ page }) => {
  const prisma = new PrismaClient();
  const suffix = Date.now();
  const studentEmail = `student-${suffix}@examai.test`;
  const title = `Kỳ thi vòng đời ${suffix}`;
  const questionContent = `Câu hỏi vòng đời ${suffix}`;
  const explanation = 'Đây là lời giải kiểm thử đã được giảng viên công bố.';
  const lecturer = await prisma.user.findUniqueOrThrow({ where: { email: 'lecturer@examai.local' } });
  const demoStudent = await prisma.user.findUniqueOrThrow({ where: { email: 'student@examai.local' } });
  const student = await prisma.user.create({
    data: { email: studentEmail, displayName: 'Thí sinh vòng đời', passwordHash: demoStudent.passwordHash, role: 'STUDENT' },
  });
  const subject = await prisma.subject.create({ data: { code: `FLOW-${suffix}`, name: `Môn vòng đời ${suffix}` } });
  await prisma.lecturerSubject.create({ data: { lecturerId: lecturer.id, subjectId: subject.id } });
  const semester = await prisma.semester.findFirstOrThrow();
  const section = await prisma.courseSection.create({ data: { code: `FLOW-${suffix}`, name: 'Lớp vòng đời', subjectId: subject.id, semesterId: semester.id, lecturerId: lecturer.id, legacyTerm: semester.name } });
  const options = [
    { content: 'Đáp án đúng', position: 0, isCorrect: true },
    { content: 'Phương án B', position: 1, isCorrect: false },
    { content: 'Phương án C', position: 2, isCorrect: false },
    { content: 'Phương án D', position: 3, isCorrect: false },
  ];
  const question = await prisma.question.create({
    data: {
      ownerId: lecturer.id, subjectId: subject.id, content: questionContent, explanation, difficulty: 'EASY', status: 'APPROVED',
      source: `e2e-${suffix}`, externalId: `question-${suffix}`, reviewedById: lecturer.id, reviewedAt: new Date(),
      options: { create: options },
    },
  });
  const exam = await prisma.exam.create({
    data: {
      creatorId: lecturer.id, subjectId: subject.id, title, type: 'CLASS_BASED', mode: 'ASYNCHRONOUS', status: 'PUBLISHED', publishedAt: new Date(),
      opensAt: new Date(Date.now() - 60_000), closesAt: new Date(Date.now() + 3_600_000), durationSeconds: 1_800, maxAttempts: 1,
      shuffleQuestions: false, shuffleOptions: false,
      candidates: { create: { studentId: student.id } },
      scopes: { create: { sectionId: section.id } },
      questions: { create: {
        originalQuestionId: question.id, originalQuestionVersion: 1, content: questionContent, explanation, difficultySnapshot: 'EASY',
        weight: 1, baseOrder: 0, shuffleOptions: false, source: `e2e-${suffix}`, options: { create: options },
      } },
    },
  });

  try {
    await login(page, studentEmail);
    const card = page.locator('.student-exam-card').filter({ hasText: title });
    await card.getByRole('button', { name: 'Xem thông tin' }).click();
    await page.getByRole('checkbox', { name: /Tôi đã đọc hướng dẫn/ }).check();
    await page.getByRole('button', { name: 'Bắt đầu làm bài' }).click();
    await page.locator('.answer-option').filter({ hasText: 'Đáp án đúng' }).click();
    await expect(page.getByText(/Đã lưu lúc/)).toBeVisible();
    await page.waitForTimeout(1_200);
    await page.locator('.navigator').getByRole('button', { name: 'Nộp bài' }).click();
    await page.getByRole('button', { name: 'Xác nhận nộp bài' }).click();
    await expect(page.getByText('Bài làm đã được ghi nhận.')).toBeVisible();
    await expect(page.getByText('Điểm và đáp án sẽ xuất hiện sau khi giảng viên công bố kết quả.')).toBeVisible();

    const storedTiming = await prisma.attemptQuestion.findFirstOrThrow({ where: { attempt: { examId: exam.id, studentId: student.id } } });
    expect(storedTiming.timeSpentSeconds).toBeGreaterThanOrEqual(1);
    await prisma.exam.update({ where: { id: exam.id }, data: { closesAt: new Date(Date.now() - 1_000) } });

    await login(page, 'lecturer@examai.local'); // trang làm bài không có sidebar; login() tự xóa phiên cũ
    await page.goto(`/lecturer/exams/${exam.id}`);
    const questionsToggle = page.getByRole('button', { name: /Đề thi đã chốt/ });
    await expect(questionsToggle).toHaveAttribute('aria-expanded', 'false');
    await expect(page.locator('.exam-published-questions')).toHaveCount(0);
    await questionsToggle.focus();
    await page.keyboard.press('Enter');
    await expect(questionsToggle).toHaveAttribute('aria-expanded', 'true');
    await expect(page.locator('.exam-published-questions li')).toHaveCount(4);
    await questionsToggle.click();
    const rosterToggle = page.getByRole('button', { name: /Danh sách thí sinh dự thi/ });
    await expect(rosterToggle).toHaveAttribute('aria-expanded', 'false');
    await rosterToggle.click();
    await expect(page.getByRole('cell', { name: studentEmail, exact: true })).toBeVisible();
    await page.setViewportSize({ width: 375, height: 812 });
    await page.getByRole('button', { name: 'Chuyển sang giao diện tối' }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.screenshot({ path: 'test-results/screenshots/exam-reports-375-dark-exam.png', fullPage: true });
    await page.goto('/lecturer/reports');
    await page.getByLabel('Tìm môn học / mã lớp').fill(section.code);
    await expect(page.locator('.report-section-card')).toHaveCount(1);
    await page.screenshot({ path: 'test-results/screenshots/exam-reports-375-dark-classes.png', fullPage: true });
    await page.getByRole('button', { name: new RegExp(section.code) }).click();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.screenshot({ path: 'test-results/screenshots/exam-reports-375-dark-list.png', fullPage: true });
    await page.locator('.report-exam-row').filter({ hasText: title }).getByRole('button', { name: 'Xem kết quả' }).click();
    await expect(page.getByRole('button', { name: 'Xuất CSV', exact: true })).toBeVisible();
    const downloading = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Xuất CSV', exact: true }).click();
    expect((await downloading).suggestedFilename()).toMatch(/^ket-qua_.*\.csv$/);
    await page.reload();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.screenshot({ path: 'test-results/screenshots/exam-reports-375-dark-detail.png', fullPage: true });
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.getByRole('button', { name: 'Chuyển sang giao diện sáng' }).click();
    await expect(page.getByText(questionContent, { exact: true }).first()).toBeVisible();
    await expect(page.getByText(`${storedTiming.timeSpentSeconds} giây`, { exact: true }).first()).toBeVisible();
    for (const label of ['Hiển thị điểm', 'Hiển thị đáp án và lời giải']) {
      await page.locator('label').filter({ hasText: label }).getByRole('checkbox').check();
    }
    await page.getByRole('button', { name: 'Công bố kết quả', exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Công bố kết quả', exact: true }).click();
    await expect(page.getByText('Đã công bố kết quả và quyền xem cho thí sinh.')).toBeVisible();

    await logout(page);
    await login(page, studentEmail);
    await page.getByRole('link', { name: 'Lịch sử làm bài', exact: true }).click();
    await page.locator('.data-row').filter({ hasText: title }).getByRole('button', { name: 'Xem lại', exact: true }).click();
    await expect(page.locator('.published-score')).toHaveText('10.00 điểm');
    await expect(page.locator('.explanation').first()).toContainText(explanation);
    await login(page, 'admin@examai.local');
    await page.goto('/admin/reports');
    await expect(page.getByRole('combobox', { name: 'Môn học', exact: true })).toBeVisible();
    await page.getByRole('link', { name: `Xem báo cáo ${title}`, exact: true }).click();
    // Kỹ thuật viên chỉ thấy số thứ tự câu, không thấy nội dung câu hỏi.
    await expect(page.getByText('Câu 1', { exact: true }).first()).toBeVisible();
    await expect(page.getByText(questionContent, { exact: true })).toHaveCount(0);
    // Bảng phân tích không lặp "Câu 1" dưới tiêu đề "Câu 1".
    await expect(page.locator('.analysis-row').first().locator('small', { hasText: /^Câu \d+$/ })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Công bố kết quả', exact: true })).toHaveCount(0);
    await page.screenshot({ path: 'test-results/screenshots/exam-reports-admin.png', fullPage: true });
    await verifyExamReports(page, prisma, exam.id, section.id);
  } finally {
    const attempts = await prisma.attempt.findMany({ where: { examId: exam.id }, select: { id: true } });
    const attemptIds = attempts.map((item) => item.id);
    if (attemptIds.length) {
      await prisma.proctoringEvent.deleteMany({ where: { attemptId: { in: attemptIds } } });
      await prisma.attemptAnswer.deleteMany({ where: { attemptQuestion: { attemptId: { in: attemptIds } } } });
      await prisma.attemptOptionOrder.deleteMany({ where: { attemptQuestion: { attemptId: { in: attemptIds } } } });
      await prisma.attemptQuestion.deleteMany({ where: { attemptId: { in: attemptIds } } });
      await prisma.attempt.deleteMany({ where: { id: { in: attemptIds } } });
    }
    await prisma.examCandidate.deleteMany({ where: { examId: exam.id } });
    await prisma.examQuestionOption.deleteMany({ where: { examQuestion: { examId: exam.id } } });
    await prisma.examQuestion.deleteMany({ where: { examId: exam.id } });
    await prisma.examScope.deleteMany({ where: { examId: exam.id } });
    await prisma.exam.deleteMany({ where: { id: exam.id } });
    await prisma.courseSection.delete({ where: { id: section.id } });
    await prisma.questionOption.deleteMany({ where: { questionId: question.id } });
    await prisma.question.deleteMany({ where: { id: question.id } });
    await prisma.lecturerSubject.deleteMany({ where: { subjectId: subject.id } });
    await prisma.subject.deleteMany({ where: { id: subject.id } });
    await prisma.user.deleteMany({ where: { id: student.id } });
    await prisma.$disconnect();
  }
});
