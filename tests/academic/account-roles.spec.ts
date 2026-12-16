import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { PrismaClient, type Role } from '@prisma/client';
import { hash } from 'argon2';
import { login } from '../e2e/helpers';
import { chooseSubject } from '../subject-combobox';

const db = new PrismaClient();
const tag = `abr-${randomUUID().slice(0, 8)}`;
const password = 'AccountRoles123!';
const email = (key: string) => `${key}-${tag}@test.local`;
const ids: string[] = [];
const subjects: { id: string; code: string; name: string }[] = [];
const sections: { id: string; code: string }[] = [];
let semesterId: string;
const account = (page: Page, key: string) => page.locator('.account-list-item').filter({ hasText: email(key) });
const reviewSwitch = (page: Page) => page.getByRole('switch', { name: 'Quyền duyệt câu hỏi' });
const training = (page: Page) => page.getByRole('tab', { name: 'Đào tạo', exact: true });
const roleFilter = (page: Page) => page.getByRole('combobox', { name: 'Lọc theo vai trò' });
const modal = (page: Page) => page.getByRole('dialog');

test.beforeAll(async () => {
  if (!new URL(process.env.DATABASE_URL ?? '').pathname.endsWith('_test')) throw Error('Cần database _test');
  const passwordHash = await hash(password);
  for (const [key, displayName, role] of [
    ['ktv', 'Kỹ thuật viên kiểm thử', 'TECHNICIAN'],
    ['gv', 'Giảng viên Phạm Minh', 'LECTURER'],
    ['gv-khac', 'Giảng viên Nguyễn Thảo', 'LECTURER'],
    ['gv-trong', 'Giảng viên Trần Khánh', 'LECTURER'],
    ['sv', 'Sinh viên Lê Tân', 'STUDENT'],
    ['sv-khac', 'Sinh viên Vũ Lan', 'STUDENT'],
  ] as [string, string, Role][]) {
    ids.push((await db.user.create({ data: { email: email(key), displayName, role, passwordHash } })).id);
  }
  for (const [letter, name] of [['A', 'Cơ sở dữ liệu'], ['B', 'Đồ họa máy tính']]) {
    subjects.push(await db.subject.create({ data: { code: `${tag}-${letter}`, name: `${name} ${tag}` } }));
  }
  await db.lecturerSubject.createMany({ data: [ids[1], ids[2]].map((lecturerId) => ({ lecturerId, subjectId: subjects[0].id })) });
  semesterId = (await db.semester.create({ data: {
    code: tag, name: tag, academicYear: '2026-2027', startsAt: new Date('2026-08-01'), endsAt: new Date('2026-12-31'),
  } })).id;
  for (const letter of ['01', '02', '03']) {
    sections.push(await db.courseSection.create({ data: {
      code: `${tag}-${letter}`, name: `Lớp dữ liệu ${letter}`, semesterId, legacyTerm: tag, lecturerId: ids[2], subjectId: subjects[0].id,
    } }));
  }
  await db.enrollment.createMany({ data: [ids[4], ids[5]].map((studentId) => ({ studentId, sectionId: sections[0].id })) });
});

test.afterAll(async () => {
  if (ids.length) {
    await db.auditLog.deleteMany({ where: { actorId: { in: ids } } });
    await db.enrollment.deleteMany({ where: { sectionId: { in: sections.map(({ id }) => id) } } });
    await db.courseSection.deleteMany({ where: { id: { in: sections.map(({ id }) => id) } } });
    if (semesterId) await db.semester.delete({ where: { id: semesterId } });
    await db.studentProfile.deleteMany({ where: { userId: { in: ids } } });
    await db.user.deleteMany({ where: { id: { in: ids } } });
    await db.subject.deleteMany({ where: { id: { in: subjects.map(({ id }) => id) } } });
  }
  await db.$disconnect();
});

test('Kỹ thuật viên quản lý đào tạo, quyền duyệt và tài khoản hàng loạt', async ({ page }) => {
  await login(page, email('ktv'), password);
  await page.goto(`/admin/users?search=${tag}`);
  const list = page.getByRole('region', { name: 'Danh sách tài khoản' });
  await expect(list.getByText(/6 tài khoản · lọc theo một vai trò/)).toBeVisible();
  await expect(list.getByRole('checkbox')).toHaveCount(0);
  await account(page, 'gv').click();
  const general = page.getByRole('tab', { name: 'Thông tin chung' });
  await general.focus();
  await general.press('ArrowRight');
  await expect(training(page)).toBeFocused();
  await expect(page).toHaveURL(/tab=training/);
  await page.getByRole('button', { name: 'Sửa môn' }).click();
  const subjectSearch = modal(page).getByRole('searchbox');
  await subjectSearch.fill(`do hoa may tinh ${tag}`);
  await subjectSearch.press('Enter');
  await expect(modal(page).getByRole('button', { name: `Bỏ môn ${subjects[1].code}` })).toBeVisible();
  await modal(page).getByRole('button', { name: 'Lưu phân công' }).click();
  await expect(page.getByRole('heading', { name: 'Môn phụ trách (2)' })).toBeVisible();
  await page.getByRole('button', { name: 'Gán thêm lớp' }).click();
  await modal(page).getByRole('checkbox', { name: new RegExp(sections[0].code, 'i') }).check();
  await modal(page).getByRole('button', { name: 'Gán thêm lớp' }).click();
  await expect(page.getByRole('heading', { name: 'Lớp học phần (1)' })).toBeVisible();
  await expect(page.getByRole('link', { name: new RegExp(sections[0].code, 'i') })).toBeVisible();
  await reviewSwitch(page).focus();
  await reviewSwitch(page).press('Space');
  await expect(reviewSwitch(page)).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByText('✓ Có quyền duyệt', { exact: true })).toBeVisible();
  await reviewSwitch(page).press('Space');
  await expect(modal(page)).toContainText('Câu hỏi đã duyệt giữ nguyên.');
  await modal(page).getByRole('button', { name: 'Hủy' }).click();
  await expect(reviewSwitch(page)).toBeFocused();
  await reviewSwitch(page).press('Space');
  await modal(page).getByRole('button', { name: 'Thu quyền duyệt' }).click();
  await expect(reviewSwitch(page)).toHaveAttribute('aria-checked', 'false');

  await account(page, 'gv-trong').click();
  await expect(reviewSwitch(page)).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Gán thêm lớp' })).toBeDisabled();
  await page.getByRole('button', { name: 'Phân công môn trước' }).click();
  await expect(modal(page)).toHaveAccessibleName(/Môn phụ trách của/);
  await modal(page).getByRole('button', { name: 'Hủy' }).click();
  await account(page, 'ktv').click();
  await expect(training(page)).toHaveCount(0);
  await expect(general).toHaveAttribute('aria-selected', 'true');
  await general.focus();
  await general.press('End');
  await expect(page.getByRole('tab', { name: 'Bảo mật' })).toBeFocused();
  await page.getByRole('tab', { name: 'Bảo mật' }).press('ArrowRight');
  await expect(general).toBeFocused();
  await expect(general).toHaveAttribute('aria-selected', 'true');

  await account(page, 'sv').click();
  await training(page).click();
  const studentCode = `SV-${tag.toUpperCase()}`;
  await page.getByRole('textbox', { name: 'Mã sinh viên', exact: true }).fill(studentCode.toLowerCase());
  await page.getByRole('button', { name: 'Lưu mã sinh viên' }).click();
  await expect(page.getByRole('textbox', { name: 'Mã sinh viên', exact: true })).toHaveValue(studentCode);
  await page.getByRole('button', { name: 'Thêm vào lớp', exact: true }).click();
  await modal(page).getByRole('checkbox', { name: new RegExp(sections[1].code, 'i') }).check();
  await modal(page).getByRole('button', { name: 'Thêm vào lớp', exact: true }).click();
  await page.getByRole('button', { name: 'Vẫn lưu thay đổi' }).click();
  await expect(page.getByRole('heading', { name: 'Lớp học phần đang học (2)' })).toBeVisible();

  await roleFilter(page).selectOption('LECTURER');
  const filter = page.getByRole('combobox', { name: 'Quyền duyệt', exact: true });
  await filter.selectOption('nosubj');
  await expect(list.locator('.account-list-item')).toHaveCount(1);
  await expect(account(page, 'gv-trong')).toBeVisible();
  await filter.selectOption('off');
  await expect(list.locator('.account-list-item')).toHaveCount(2);
  await chooseSubject(page.getByRole('button', { name: 'Môn phụ trách', exact: true }), { id: subjects[1].id });
  await expect(list.locator('.account-list-item')).toHaveCount(1);
  await expect(account(page, 'gv')).toBeVisible();
  await roleFilter(page).selectOption('STUDENT');
  await roleFilter(page).selectOption('LECTURER');
  await expect(filter).toHaveValue('');
  await expect(page).not.toHaveURL(/subjectId=/);
  await expect(list.locator('.account-list-item')).toHaveCount(3);
  await list.getByRole('checkbox', { name: 'Chọn tất cả trên trang' }).check();
  await expect(list.getByText('Đã chọn 3 giảng viên')).toBeVisible();
  await list.getByRole('button', { name: 'Cấp quyền duyệt' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Đã cấp quyền duyệt cho 2 giảng viên, bỏ qua 1 người chưa có môn' })).toBeVisible();
  await filter.selectOption('on');
  await expect(list.locator('.account-list-item')).toHaveCount(2);
  await list.getByRole('checkbox', { name: 'Chọn tất cả trên trang' }).check();
  await list.getByRole('button', { name: 'Thu quyền duyệt' }).click();
  await expect(modal(page)).toContainText('Giảng viên Phạm Minh');
  await expect(modal(page)).toContainText('Giảng viên Nguyễn Thảo');
  await modal(page).getByRole('button', { name: 'Thu quyền duyệt' }).click();
  await expect(list.locator('.account-list-item')).toHaveCount(0);
  await filter.selectOption('nosubj');
  await expect(list.locator('.account-list-item')).toHaveCount(1);
  await list.getByRole('checkbox', { name: 'Chọn tất cả trên trang' }).check();
  await list.getByRole('button', { name: 'Thêm môn…' }).click();
  await modal(page).getByRole('searchbox').fill(subjects[0].code);
  await modal(page).getByRole('searchbox').press('Enter');
  await modal(page).getByRole('button', { name: 'Thêm môn', exact: true }).click();
  await expect(list.locator('.account-list-item')).toHaveCount(0);

  await roleFilter(page).selectOption('STUDENT');
  await page.getByRole('combobox', { name: 'Lọc theo lớp' }).selectOption(sections[0].id);
  await expect(list.locator('.account-list-item')).toHaveCount(2);
  await list.getByRole('checkbox', { name: 'Chọn tất cả trên trang' }).check();
  await list.getByRole('button', { name: 'Thêm vào lớp…' }).click();
  await modal(page).getByRole('checkbox', { name: new RegExp(sections[2].code, 'i') }).check();
  await modal(page).getByRole('button', { name: 'Thêm vào lớp', exact: true }).click();
  await page.getByRole('button', { name: 'Vẫn lưu thay đổi' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Đã thêm 2 sinh viên vào lớp' })).toBeVisible();
  for (const width of [1440, 1024, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  }
});
