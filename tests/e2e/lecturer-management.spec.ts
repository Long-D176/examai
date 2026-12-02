import { chooseSubject } from '../subject-combobox';
import { expect, test, type Page } from '@playwright/test';
import { PrismaClient } from '@prisma/client';
import { login, openAccount } from './helpers';

test.setTimeout(120_000);

// Mô hình hiện hành: Admin phân môn và quyền duyệt từ trang Tài khoản; lớp học phần do Admin quản lý
// (tests/academic), form tạo kỳ thi được kiểm ở asynchronous-exam.spec.ts. Bài này giữ phần ngân hàng câu hỏi dùng chung.

async function openQuestion(page: Page, text: string) {
  const row = page.locator('.question-row').filter({ hasText: text });
  await row.locator('.question-summary').click();
  await expect(page.locator('.question-detail-title')).toHaveText(text);
  return row;
}

test('admin phân môn để giảng viên quản lý và duyệt câu hỏi dùng chung', async ({ page }) => {
  const prisma = new PrismaClient();
  const stamp = Date.now();
  const code = `QA-${stamp}`;
  const primaryLecturerEmail = `primary-${stamp}@examai.test`;
  const sharedLecturerEmail = `shared-${stamp}@examai.test`;
  let primaryLecturerId = '';
  let sharedLecturerId = '';
  let subjectId = '';
  try {
    const demoLecturer = await prisma.user.findUniqueOrThrow({ where: { email: 'lecturer@examai.local' }, select: { passwordHash: true } });
    primaryLecturerId = (await prisma.user.create({ data: { email: primaryLecturerEmail, displayName: 'Giảng viên kiểm thử', passwordHash: demoLecturer.passwordHash, role: 'LECTURER' } })).id;
    sharedLecturerId = (await prisma.user.create({ data: { email: sharedLecturerEmail, displayName: 'Giảng viên dùng chung', passwordHash: demoLecturer.passwordHash, role: 'LECTURER' } })).id;
    subjectId = (await prisma.subject.create({ data: { code, name: code } })).id;

    // Admin phân môn cho cả hai giảng viên và cấp quyền duyệt cho người thứ hai.
    await login(page, 'admin@examai.local');
    for (const email of [primaryLecturerEmail, sharedLecturerEmail]) {
      await openAccount(page, email);
      await page.getByRole('button', { name: 'Phân công môn' }).click();
      await page.getByRole('dialog').locator('label').filter({ hasText: code }).getByRole('checkbox').check();
      await page.getByRole('dialog').getByRole('button', { name: 'Lưu phân công' }).click();
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await page.getByRole('tab', { name: 'Đào tạo' }).click();
      await expect(page.locator('.account-subject-tags')).toContainText(code);
    }
    await page.getByRole('button', { name: 'Sửa hồ sơ' }).click();
    await page.getByRole('dialog').locator('label').filter({ hasText: 'Cho phép duyệt câu hỏi' }).getByRole('checkbox').check();
    await page.getByRole('dialog').getByRole('button', { name: 'Lưu thay đổi' }).click();
    await expect.poll(async () => (await prisma.user.findUniqueOrThrow({ where: { id: sharedLecturerId } })).canReviewQuestions).toBe(true);

    // Giảng viên chính tạo, sửa và gửi duyệt; không tự duyệt được.
    await login(page, primaryLecturerEmail);
    await page.goto('/lecturer/questions');
    await page.getByRole('button', { name: 'Tạo câu hỏi', exact: true }).click();
    // Trang soạn riêng: chọn môn trước, rồi soạn bằng trình soạn rich text.
    await page.locator('.composer-subject').filter({ hasText: code }).click();
    await page.getByRole('radio', { name: 'Trung bình', exact: true }).click();
    await page.getByRole('textbox', { name: 'Nội dung câu hỏi', exact: true }).fill('Câu hỏi kiểm thử chức năng giảng viên');
    for (const letter of ['A', 'B', 'C', 'D']) await page.getByRole('textbox', { name: `Phương án ${letter}`, exact: true }).fill(`Lựa chọn ${letter}`);
    await page.getByRole('radio', { name: 'A', exact: true }).click();
    await page.getByRole('button', { name: 'Lưu và soạn câu tiếp', exact: true }).click();
    await expect(page.getByText(/Đã lưu câu 1 vào bản nháp/)).toBeVisible();
    await page.locator('.composer-back').click();
    await page.getByRole('button', { name: /^Bộ lọc/ }).click();
    await chooseSubject(page.getByLabel('Lọc theo môn'), { label: code });
    await page.getByRole('button', { name: 'Xong', exact: true }).click();
    await expect(page.locator('.question-row')).toHaveCount(1);
    await openQuestion(page, 'Câu hỏi kiểm thử chức năng giảng viên');
    await page.locator('.question-detail-actions').getByRole('button', { name: 'Chỉnh sửa' }).click();
    await expect(page).toHaveURL(/\/lecturer\/questions\/[^/]+\/edit$/);
    const stem = page.getByRole('textbox', { name: 'Nội dung câu hỏi', exact: true });
    await expect(stem).toContainText('Câu hỏi kiểm thử chức năng giảng viên');
    await stem.fill('Câu hỏi đã chỉnh sửa');
    await page.getByRole('button', { name: 'Lưu thay đổi', exact: true }).click();
    await expect(page).toHaveURL(/\/lecturer\/questions\?subjectId=/);
    await openQuestion(page, 'Câu hỏi đã chỉnh sửa');
    await page.locator('.question-detail-actions').getByRole('button', { name: 'Gửi duyệt' }).click();
    await expect(page.locator('.question-row').filter({ hasText: 'Câu hỏi đã chỉnh sửa' })).toContainText('Chờ duyệt');
    await expect(page.getByRole('button', { name: 'Phê duyệt' })).toHaveCount(0);

    // Đồng nghiệp có quyền duyệt thấy câu dùng chung, không sửa được nhưng phê duyệt được.
    await login(page, sharedLecturerEmail);
    await page.goto('/lecturer/questions');
    await page.getByRole('button', { name: /^Bộ lọc/ }).click();
    await chooseSubject(page.getByLabel('Lọc theo môn'), { label: code });
    await page.getByRole('button', { name: 'Xong', exact: true }).click();
    const shared = await openQuestion(page, 'Câu hỏi đã chỉnh sửa');
    await expect(shared).toContainText('Chia sẻ bởi Giảng viên kiểm thử');
    await expect(page.locator('.question-detail-actions')).toHaveCount(0);
    await page.locator('.question-review-bar').getByRole('button', { name: 'Phê duyệt' }).click();
    await expect(shared).toContainText('Đã duyệt');

    // Upload JSON: xem trước rồi xác nhận, câu mới vào trạng thái chờ duyệt.
    await login(page, primaryLecturerEmail);
    await page.goto('/lecturer/questions');
    await page.getByRole('button', { name: 'Tải tệp câu hỏi', exact: true }).click();
    const upload = page; // chỉ một form đang mở
    await chooseSubject(upload.getByRole('button', { name: 'Môn học', exact: true }), { label: code });
    await upload.getByLabel('Tệp câu hỏi').setInputFiles({
      name: `${code}.json`, mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify([{ id: `${code}-uploaded`, question: 'Câu hỏi được upload dùng chung', options: ['Một', 'Hai', 'Ba', 'Bốn'], correct_answer: 0, difficulty: 'EASY', source: 'e2e-upload' }])),
    });
    await upload.getByRole('button', { name: 'Xem trước khi nhập' }).click();
    await page.getByRole('button', { name: /Nhập 1 câu/ }).click();
    await expect(page.getByText(/Đã tạo 1 câu chờ duyệt/)).toBeVisible();
    await page.getByRole('button', { name: 'Xem trong ngân hàng câu hỏi' }).click();
    await page.getByRole('button', { name: /^Bộ lọc/ }).click();
    await chooseSubject(page.getByLabel('Lọc theo môn'), { label: code });
    await page.getByRole('button', { name: 'Xong', exact: true }).click();
    await expect(page.locator('.question-row').filter({ hasText: 'Câu hỏi được upload dùng chung' })).toContainText('Chờ duyệt');
  } finally {
    if (subjectId) {
      await prisma.questionOption.deleteMany({ where: { question: { subjectId } } });
      await prisma.question.deleteMany({ where: { subjectId } });
      await prisma.lecturerSubject.deleteMany({ where: { subjectId } });
    }
    for (const id of [primaryLecturerId, sharedLecturerId].filter(Boolean)) {
      await prisma.importError.deleteMany({ where: { batch: { ownerId: id } } });
      await prisma.importBatch.deleteMany({ where: { ownerId: id } });
      await prisma.session.deleteMany({ where: { userId: id } });
    }
    if (subjectId) await prisma.subject.deleteMany({ where: { id: subjectId } });
    await prisma.user.deleteMany({ where: { id: { in: [primaryLecturerId, sharedLecturerId].filter(Boolean) } } }).catch(() => {});
    await prisma.$disconnect();
  }
});
