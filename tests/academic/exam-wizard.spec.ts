import { test, expect, request } from '@playwright/test';
import { PrismaClient } from '@prisma/client';
import { hash } from 'argon2';

function localDateTime(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}T${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

test('four-step exam wizard saves, reviews and publishes a frozen roster', async ({ page }) => {
  const prisma = new PrismaClient();
  const suffix = Date.now().toString();
  const password = 'WizardTest123!';
  const passwordHash = await hash(password);
  const lecturer = await prisma.user.create({ data: { email: `wizard-lecturer-${suffix}@test.local`, displayName: 'Giảng viên kiểm thử', role: 'LECTURER', passwordHash } });
  const student = await prisma.user.create({ data: { email: `wizard-student-${suffix}@test.local`, displayName: 'Sinh viên kiểm thử', role: 'STUDENT', passwordHash } });
  const subject = await prisma.subject.create({ data: { code: `WIZ-${suffix}`, name: 'Môn kiểm thử wizard' } });
  const semester = await prisma.semester.create({ data: { code: `WIZ-HK-${suffix}`, name: 'Học kỳ kiểm thử wizard', academicYear: '2026-2027', startsAt: new Date('2026-01-01'), endsAt: new Date('2027-01-01'), mappingVerified: true } });
  await prisma.lecturerSubject.create({ data: { lecturerId: lecturer.id, subjectId: subject.id } });
  const section = await prisma.courseSection.create({ data: { code: `WIZ-01-${suffix}`, name: 'Lớp wizard 01', legacyTerm: semester.name, subjectId: subject.id, semesterId: semester.id, lecturerId: lecturer.id } });
  await prisma.enrollment.create({ data: { studentId: student.id, sectionId: section.id, status: 'ENROLLED' } });
  await prisma.question.create({ data: { ownerId: lecturer.id, subjectId: subject.id, content: 'Câu hỏi kiểm thử wizard?', difficulty: 'EASY', status: 'APPROVED', source: 'wizard-test', externalId: suffix, options: { create: [0, 1, 2, 3].map((position) => ({ position, content: `Phương án ${position + 1}`, isCorrect: position === 0 })) } } });
  try {
    await page.setViewportSize({ width: 1600, height: 900 });
    await page.goto('/');
    await page.getByLabel('Email', { exact: true }).fill(lecturer.email);
    await page.getByLabel('Mật khẩu', { exact: true }).fill(password);
    await page.getByRole('button', { name: 'Tiếp tục', exact: true }).click();
    await expect(page).toHaveURL(/\/lecturer\/dashboard$/);
    await page.goto(`/lecturer/exams?create=1&subjectId=${subject.id}&semesterId=${semester.id}`);
    await expect(page.locator('.exam-create-form input[type="hidden"][name="subjectId"]')).toHaveValue(subject.id);
    await page.getByLabel('Tên kỳ thi', { exact: true }).fill(`Bài thi wizard ${suffix}`);
    await page.getByLabel('Mở lúc').fill(localDateTime(new Date(Date.now() + 2 * 60 * 60_000)));
    await page.screenshot({ path: 'test-results/screenshots/exam-wizard-step-1.png', fullPage: true });
    await page.getByRole('button', { name: 'Lưu nháp và tiếp tục' }).click();
    await expect(page).toHaveURL(/\/lecturer\/exams\/[0-9a-f-]+\?step=2$/);
    const examId = new URL(page.url()).pathname.split('/').pop()!;
    await expect(page.getByRole('heading', { name: 'Chọn lớp học phần' })).toBeVisible();
    await expect(page.locator('.assignment-option input[type="radio"]')).toHaveCount(1);
    await page.getByText('Lớp wizard 01').first().click();
    await page.getByRole('button', { name: 'Lưu lớp học phần' }).click();
    await expect(page.getByText('Sinh viên kiểm thử')).toBeVisible();
    await page.screenshot({ path: 'test-results/screenshots/exam-wizard-step-2-scope.png', fullPage: true });
    await page.getByRole('button', { name: 'Tiếp tục: thiết lập đề' }).click();
    await expect(page).toHaveURL(/\?step=3$/);
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Ma trận câu hỏi' })).toBeVisible();
    await expect(page.getByText('Câu hỏi kiểm thử wizard?')).toHaveCount(0);
    await page.screenshot({ path: 'test-results/screenshots/exam-wizard-step-3-matrix.png', fullPage: true });
    await page.setViewportSize({ width: 900, height: 900 });
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.screenshot({ path: 'test-results/screenshots/exam-wizard-tablet.png', fullPage: true, animations: 'disabled' });
    await page.setViewportSize({ width: 1600, height: 900 });
    await page.getByRole('button', { name: 'Chuyển sang giao diện tối' }).click();
    await page.screenshot({ path: 'test-results/screenshots/exam-wizard-step-3-dark.png', fullPage: true });
    await page.getByRole('button', { name: 'Chuyển sang giao diện sáng' }).click();
    await page.getByRole('tab', { name: 'Chọn thủ công' }).click();
    await page.locator('.selection-row input[type="checkbox"]').first().check();
    await page.getByLabel('Tìm câu hỏi đã duyệt').fill('không có câu này');
    await expect(page.getByText('Đã chọn 1 câu')).toBeVisible();
    await page.getByLabel('Chỉ xem câu đã chọn').check();
    await expect(page.getByText('Câu hỏi kiểm thử wizard?')).toBeVisible();
    await page.getByRole('button', { name: 'Lưu câu hỏi' }).click();
    await page.getByRole('tab', { name: 'Chọn tự động' }).click();
    // Câu chọn tay được ghim (D99): chọn tự động chỉ bốc phần còn lại, không hỏi thay danh sách.
    await page.getByRole('button', { name: 'Lưu và chọn tự động phần còn lại' }).click();
    await expect(page.getByText('1 câu đã lưu')).toBeVisible();
    await expect(page.getByRole('heading', { name: /Đề thi hiện tại\s*1 câu/ })).toBeVisible();
    await expect(page.locator('.paper-editor .paper-row')).toHaveCount(1);
    await expect(page.locator('.paper-editor .paper-row').first()).toContainText('Câu hỏi kiểm thử wizard?');
    await expect(page.locator('.paper-editor .paper-row').first()).toContainText('Ghim');
    await page.screenshot({ path: 'test-results/screenshots/exam-wizard-step-3-preview.png', fullPage: true });
    await page.getByRole('button', { name: /^Kiểm tra/ }).click();
    await expect(page.getByRole('heading', { name: 'Trạng thái kiểm tra' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Công bố kỳ thi' })).toBeEnabled();
    await page.screenshot({ path: 'test-results/screenshots/exam-wizard-step-4.png', fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: 'test-results/screenshots/exam-wizard-mobile.png', fullPage: true, animations: 'disabled' });
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.getByRole('button', { name: 'Công bố kỳ thi' }).click();
    await page.getByRole('button', { name: 'Xác nhận công bố' }).click();
    await expect(page.getByRole('button', { name: /Đề thi đã chốt.*1 câu/ })).toBeVisible();
    expect((await prisma.exam.findUniqueOrThrow({ where: { id: examId } })).status).toBe('PUBLISHED');
    expect(await prisma.examCandidate.count({ where: { examId, studentId: student.id } })).toBe(1);
    const studentContext = await request.newContext({ baseURL: 'http://127.0.0.1:3001/api/v1/' });
    try {
      expect((await studentContext.post('auth/login', { data: { email: student.email, password } })).status()).toBe(201);
      const exams = await (await studentContext.get('my/exams')).json();
      expect(exams.items.some((item: { id: string }) => item.id === examId)).toBe(true);
    } finally { await studentContext.dispose(); }
  } finally { await prisma.$disconnect(); }
});

test('admin creates a centralized exam, assigns a lecturer who builds and publishes the paper', async ({ page }) => {
  const prisma = new PrismaClient();
  const suffix = Date.now().toString();
  const password = 'WizardAdmin123!';
  const passwordHash = await hash(password);
  const admin = await prisma.user.create({ data: { email: `wizard-admin-${suffix}@test.local`, displayName: 'Admin kiểm thử', role: 'TECHNICIAN', passwordHash } });
  const lecturer = await prisma.user.create({ data: { email: `wizard-owner-${suffix}@test.local`, displayName: 'Giảng viên lớp', role: 'LECTURER', passwordHash } });
  const outsider = await prisma.user.create({ data: { email: `wizard-outsider-${suffix}@test.local`, displayName: 'Giảng viên ngoài môn', role: 'LECTURER', passwordHash } });
  const student = await prisma.user.create({ data: { email: `wizard-candidate-${suffix}@test.local`, displayName: 'Thí sinh tập trung', role: 'STUDENT', passwordHash } });
  const subject = await prisma.subject.create({ data: { code: `CENT-${suffix}`, name: 'Môn tập trung kiểm thử' } });
  const semester = await prisma.semester.create({ data: { code: `CENT-HK-${suffix}`, name: 'Học kỳ tập trung kiểm thử', academicYear: '2026-2027', startsAt: new Date('2026-01-01'), endsAt: new Date('2027-01-01'), mappingVerified: true } });
  await prisma.lecturerSubject.createMany({ data: [{ lecturerId: lecturer.id, subjectId: subject.id }, { lecturerId: outsider.id, subjectId: subject.id }] });
  const section = await prisma.courseSection.create({ data: { code: `CENT-01-${suffix}`, name: 'Lớp tập trung 01', legacyTerm: semester.name, subjectId: subject.id, semesterId: semester.id, lecturerId: lecturer.id } });
  await prisma.enrollment.create({ data: { sectionId: section.id, studentId: student.id, status: 'ENROLLED' } });
  await prisma.question.create({ data: { ownerId: lecturer.id, subjectId: subject.id, content: 'Câu tập trung kiểm thử?', difficulty: 'EASY', status: 'APPROVED', source: 'wizard-test', externalId: suffix, options: { create: [0, 1, 2, 3].map((position) => ({ position, content: `Lựa chọn ${position + 1}`, isCorrect: position === 0 })) } } });
  const login = async (email: string, landing: RegExp) => {
    await page.context().clearCookies();
    await page.goto('/');
    await page.getByLabel('Email', { exact: true }).fill(email);
    await page.getByLabel('Mật khẩu', { exact: true }).fill(password);
    await page.getByRole('button', { name: 'Tiếp tục', exact: true }).click();
    await expect(page).toHaveURL(landing);
  };
  try {
    await page.setViewportSize({ width: 1600, height: 900 });
    await login(admin.email, /\/admin\/dashboard$/);
    await page.goto(`/admin/exams?create=1&subjectId=${subject.id}&semesterId=${semester.id}`);
    await expect(page.getByRole('heading', { name: 'Tạo kỳ thi tập trung' })).toBeVisible();
    await expect(page.locator('.exam-wizard-progress')).toContainText('Giao ra đề');
    await page.getByLabel('Tên kỳ thi', { exact: true }).fill(`Kỳ thi tập trung wizard ${suffix}`);
    await page.getByLabel('Mở lúc').fill(localDateTime(new Date(Date.now() + 2 * 60 * 60_000)));
    await page.getByRole('button', { name: 'Lưu nháp và tiếp tục' }).click();
    await expect(page).toHaveURL(/\?step=2$/);
    const examId = new URL(page.url()).pathname.split('/').pop()!;
    await expect(page.getByText('Phạm vi tập trung tự động')).toBeVisible();
    await page.getByRole('button', { name: 'Xác nhận phạm vi tự động' }).click();
    await expect(page.locator('.assignment-option').getByText('Lớp tập trung 01')).toBeVisible();
    await page.getByRole('button', { name: 'Tiếp tục: giao ra đề' }).click();
    await expect(page).toHaveURL(/\?step=3$/);
    // Admin không có ma trận/chọn câu; chỉ GV dạy lớp HP của môn trong học kỳ được liệt kê.
    await expect(page.getByRole('heading', { name: 'Giao giảng viên ra đề' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Lưu và chọn tự động' })).toHaveCount(0);
    await expect(page.getByRole('radio')).toHaveCount(1);
    await expect(page.getByText('Giảng viên ngoài môn')).toHaveCount(0);
    await page.getByRole('radio').check();
    await page.getByRole('button', { name: 'Giao ra đề', exact: true }).click();
    await expect(page.getByText('Đã giao giảng viên ra đề.')).toBeVisible();
    await page.screenshot({ path: 'test-results/screenshots/exam-wizard-admin-assign.png', fullPage: true });
    const csrf = (await page.context().cookies()).find((cookie) => cookie.name === 'examai_csrf')?.value ?? '';
    const detail = await (await page.request.get(`/api/v1/exams/${examId}`)).json();
    const adminRules = await page.request.put(`/api/v1/exams/${examId}/rules`, { headers: { 'x-csrf-token': csrf }, data: { rules: [{ difficulty: 'EASY', count: 1, weight: 1 }], expectedUpdatedAt: detail.updatedAt } });
    expect(adminRules.status()).toBe(403);
    await page.getByRole('button', { name: /^Kiểm tra/ }).click();
    await expect(page.getByText('Giảng viên ra đề sẽ công bố')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Công bố kỳ thi' })).toHaveCount(0);
    await page.screenshot({ path: 'test-results/screenshots/exam-wizard-admin-review.png', fullPage: true });
    expect((await prisma.exam.findUniqueOrThrow({ where: { id: examId } })).authorId).toBe(lecturer.id);

    await login(lecturer.email, /\/lecturer\/dashboard$/);
    await page.goto('/lecturer/exams');
    await expect(page.getByText('Ra đề: Giảng viên lớp')).toBeVisible();
    await page.getByRole('link', { name: `Kỳ thi tập trung wizard ${suffix}` }).click();
    await expect(page.getByRole('heading', { name: 'Ra đề kỳ thi tập trung' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Xóa bản nháp' })).toHaveCount(0);
    await page.goto(`/lecturer/exams/${examId}?step=3`);
    await page.getByRole('button', { name: 'Lưu và chọn tự động' }).click();
    await expect(page.getByText('1 câu đã lưu')).toBeVisible();
    await page.getByRole('button', { name: /^Kiểm tra/ }).click();
    await expect(page.getByText('Tập trung', { exact: true }).first()).toBeVisible();
    await page.screenshot({ path: 'test-results/screenshots/exam-wizard-author-review.png', fullPage: true });
    await page.getByRole('button', { name: 'Công bố kỳ thi' }).click();
    await page.getByRole('button', { name: 'Xác nhận công bố' }).click();
    await expect(page.getByRole('button', { name: /Đề thi đã chốt.*1 câu/ })).toBeVisible();
    const published = await prisma.exam.findUniqueOrThrow({ where: { id: examId } });
    expect(published).toMatchObject({ type: 'CENTRALIZED', status: 'PUBLISHED', creatorId: admin.id, authorId: lecturer.id });
    expect(await prisma.examCandidate.count({ where: { examId, studentId: student.id } })).toBe(1);
  } finally { await prisma.$disconnect(); }
});
