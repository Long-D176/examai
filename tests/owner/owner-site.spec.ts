import { createLecturerWithSubjects, importLecturerSubjects } from '../e2e/lecturer-subjects';
import { login, openAccount } from '../e2e/helpers';
import { test, expect, type Page } from '@playwright/test';
import { PrismaClient } from '@prisma/client';
import { hash } from 'argon2';
import { randomBytes } from 'node:crypto';
import { base32Encode, encryptSecret, totp } from '../../apps/api/src/modules/owner/totp';

const APP = 'http://127.0.0.1:5174';
const db = new PrismaClient();
const tag = `own${Date.now().toString(36)}`;
const ownerEmail = `owner-${tag}@test.local`;
const ownerPassword = 'OwnerE2E-Pass1!';
const tempPassword = 'Temp-Pass-123';
const secret = base32Encode(randomBytes(20));
const created: string[] = [];
let ownerId = '';

/** Mã TOTP mới: xóa bước đã dùng để thao tác kế tiếp trong cùng 30 giây không bị coi là dùng lại. */
async function freshCode() {
  await db.ownerTotp.update({ where: { userId: ownerId }, data: { lastUsedStep: null } });
  return totp(secret);
}

async function ownerLogin(page: Page) {
  await page.goto('/');
  await page.getByLabel('Email', { exact: true }).fill(ownerEmail);
  await page.getByLabel('Mật khẩu').fill(ownerPassword);
  await page.getByRole('button', { name: 'Tiếp tục' }).click();
  await expect(page.getByRole('heading', { name: 'Xác thực 2 bước' })).toBeVisible();
  await page.getByLabel('Mã xác thực').fill(await freshCode());
  await page.getByRole('button', { name: 'Đăng nhập' }).click();
  await expect(page.getByRole('heading', { name: 'Tài khoản', exact: true })).toBeVisible();
}

test.beforeAll(async () => {
  if (!new URL(process.env.DATABASE_URL ?? '').pathname.endsWith('_test')) throw new Error('Chỉ dùng DB _test');
  const owner = await db.user.create({ data: { email: ownerEmail, displayName: 'Admin E2E', role: 'OWNER', passwordHash: await hash(ownerPassword) } });
  ownerId = owner.id;
  await db.ownerTotp.create({ data: { userId: owner.id, secretEnc: encryptSecret(secret), confirmedAt: new Date() } });
});

test.afterAll(async () => {
  const ids = [ownerId, ...created];
  await db.enrollment.deleteMany({ where: { studentId: { in: ids } } });
  await db.lecturerSubject.deleteMany({ where: { lecturerId: { in: ids } } });
  await db.studentProfile.deleteMany({ where: { userId: { in: ids } } });
  await db.auditLog.deleteMany({ where: { OR: [{ actorId: { in: ids } }, { entityId: { in: ids } }] } });
  await db.user.deleteMany({ where: { id: { in: ids } } });
  await db.$disconnect();
});

test('Admin đăng nhập bằng TOTP, tạo đủ 3 vai trò và đổi thí sinh thành giảng viên', async ({ page, browser }) => {
  await ownerLogin(page);

  const emails = { TECHNICIAN: `tech-${tag}@test.local`, LECTURER: `lect-${tag}@test.local`, STUDENT: `stud-${tag}@test.local` } as const;
  const labels = { TECHNICIAN: 'Kỹ thuật viên', LECTURER: 'Giảng viên', STUDENT: 'Thí sinh' } as const;
  for (const role of ['TECHNICIAN', 'LECTURER', 'STUDENT'] as const) {
    await page.getByRole('button', { name: 'Tạo tài khoản' }).click();
    const dialog = page.getByRole('dialog', { name: 'Tạo tài khoản' });
    await dialog.getByText(labels[role], { exact: true }).click();
    await dialog.getByLabel('Họ tên').fill(`${labels[role]} ${tag}`);
    await dialog.getByLabel('Email', { exact: true }).fill(emails[role]);
    await dialog.getByLabel('Mật khẩu tạm').fill(tempPassword);
    if (role === 'STUDENT') await dialog.getByLabel('Mã sinh viên').fill(`${tag}SV`.toUpperCase());
    await dialog.getByRole('button', { name: `Tạo ${labels[role]}` }).click();
    await expect(page.getByRole('status')).toContainText(`Đã tạo ${labels[role]} ${emails[role]}`);
    const user = await db.user.findUniqueOrThrow({ where: { email: emails[role] } });
    created.push(user.id);
    expect(user.role).toBe(role);
    expect(user.mustChangePassword).toBe(true);
  }
  // Admin không có lựa chọn tạo Admin.
  await page.getByRole('button', { name: 'Tạo tài khoản' }).click();
  await expect(page.getByRole('dialog', { name: 'Tạo tài khoản' }).getByRole('radio')).toHaveCount(3);
  await page.getByRole('button', { name: 'Hủy' }).click();

  // Đổi vai trò: thí sinh → giảng viên qua 3 bước.
  await page.getByPlaceholder('Tên hoặc email').fill(emails.STUDENT);
  const row = page.getByRole('row').filter({ hasText: emails.STUDENT });
  await expect(row).toHaveCount(1);
  await row.getByRole('button', { name: 'Đổi vai trò' }).click();
  const dialog = page.getByRole('dialog', { name: `Đổi vai trò — ${emails.STUDENT}` });
  await dialog.getByText('Giảng viên', { exact: true }).click();
  await dialog.getByRole('button', { name: 'Xem trước' }).click();
  await expect(dialog.getByText('Sẽ thay đổi')).toBeVisible();
  await expect(dialog.getByText('Cần xử lý trước')).toHaveCount(0);
  await page.screenshot({ path: 'test-results/screenshots/owner-role-preview.png' });
  await dialog.getByRole('button', { name: 'Tiếp tục' }).click();
  await dialog.getByLabel('Lý do').fill('Chuyển sang làm trợ giảng');
  await dialog.getByLabel('Mã xác thực 2 bước').fill(await freshCode());
  await dialog.getByRole('button', { name: 'Xác nhận đổi vai trò' }).click();
  await expect(page.getByRole('status')).toContainText('thành Giảng viên');
  await page.getByPlaceholder('Tên hoặc email').fill('');
  await page.screenshot({ path: 'test-results/screenshots/owner-accounts.png', fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: 'test-results/screenshots/owner-accounts-mobile.png', fullPage: true });
  await page.setViewportSize({ width: 1280, height: 720 });
  expect((await db.user.findUniqueOrThrow({ where: { email: emails.STUDENT } })).role).toBe('LECTURER');

  // Nhật ký ghi nhận đổi vai trò kèm lý do.
  await page.getByRole('button', { name: 'Nhật ký' }).click();
  await expect(page.getByRole('row').filter({ hasText: 'Đổi vai trò' }).first()).toContainText('Thí sinh → Giảng viên');

  // Tài khoản vừa đổi đăng nhập app chính, đổi mật khẩu lần đầu và thấy giao diện giảng viên.
  const app = await browser.newPage({ baseURL: APP });
  await app.goto('/');
  await app.getByLabel('Email', { exact: true }).fill(emails.STUDENT);
  await app.locator('input[name="password"]').fill(tempPassword);
  await app.getByRole('button', { name: 'Tiếp tục', exact: true }).click();
  await app.locator('input[name="currentPassword"]').fill(tempPassword);
  await app.locator('input[name="newPassword"]').fill('Changed-Pass-456');
  await app.locator('input[name="confirmPassword"]').fill('Changed-Pass-456');
  await app.getByRole('button', { name: 'Đổi mật khẩu', exact: true }).click();
  await app.getByLabel('Email', { exact: true }).fill(emails.STUDENT);
  await app.locator('input[name="password"]').fill('Changed-Pass-456');
  await app.getByRole('button', { name: 'Tiếp tục', exact: true }).click();
  await expect(app).toHaveURL(/\/lecturer\/dashboard$/);
  await expect(app.locator('.app-shell.lecturer-shell')).toBeVisible();
  await app.close();
});

test('app chính từ chối tài khoản Admin; site Admin từ chối kỹ thuật viên', async ({ page, browser }) => {
  const app = await browser.newPage({ baseURL: APP });
  await app.goto('/');
  await app.getByLabel('Email', { exact: true }).fill(ownerEmail);
  await app.locator('input[name="password"]').fill(ownerPassword);
  await app.getByRole('button', { name: 'Tiếp tục', exact: true }).click();
  // App chính hiển thị thông báo chung của nó, giống hệt khi sai mật khẩu.
  await expect(app.getByRole('alert')).toContainText('Email hoặc mật khẩu không chính xác');
  await expect(app.locator('.app-shell')).toHaveCount(0);
  await app.close();

  await page.goto('/');
  await page.getByLabel('Email', { exact: true }).fill('admin@examai.local');
  await page.getByLabel('Mật khẩu').fill('Demo123!');
  await page.getByRole('button', { name: 'Tiếp tục' }).click();
  await expect(page.getByRole('alert')).toContainText('Email hoặc mật khẩu không đúng');
});


test('Admin nhập danh sách CSV và thấy tài khoản mới trong bảng', async ({ page }) => {
  await ownerLogin(page);
  const email = `import-${tag}@test.local`;
  await page.getByRole('button', { name: 'Nhập danh sách', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Nhập danh sách tài khoản', exact: true });
  await dialog.getByLabel('Tệp danh sách').setInputFiles({ name: 'tai-khoan.csv', mimeType: 'text/csv', buffer: Buffer.from(`Họ và tên,Email,Vai trò
Giảng viên nhập CSV,${email},Giảng viên`) });
  await dialog.getByRole('button', { name: 'Xem trước', exact: true }).click();
  await expect(dialog.getByRole('row').filter({ hasText: email })).toContainText('Tạo mới');
  await dialog.getByRole('button', { name: 'Nhập 1 giảng viên', exact: true }).click();
  await expect(dialog.getByRole('status')).toContainText('Đã tạo 1 tài khoản');
  const user = await db.user.findUniqueOrThrow({ where: { email } });
  created.push(user.id);
  expect(user.role).toBe('LECTURER');
  expect(user.mustChangePassword).toBe(true);
  const downloadEvent = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Tải tệp mật khẩu (1)' }).click();
  expect((await downloadEvent).suggestedFilename()).toMatch(/mat-khau-ban-dau.*\.csv$/);
  await dialog.getByRole('button', { name: 'Đóng', exact: true }).last().click();
  await page.getByPlaceholder('Tên hoặc email').fill(email);
  await expect(page.getByRole('row').filter({ hasText: email })).toHaveCount(1);
});

for (const reduced of [false, true]) test('môn phụ trách: Owner tạo và nhập giảng viên' + (reduced ? ' với reduced motion' : ''), async ({ page, browser }) => {
  if (!new URL(process.env.DATABASE_URL ?? '').pathname.endsWith('_test')) throw new Error('Only *_test databases');
  const subjects = [];
  const marker = 'subjects-' + reduced + '-' + tag;
  const manualEmail = 'manual-' + marker + '@test.local';
  const importEmail = 'import-' + marker + '@test.local';
  const technicianEmail = 'tech-' + marker + '@test.local';
  try {
    for (let i = 0; i < 3; i++) subjects.push(await db.subject.create({data:{code: marker + '-' + i,name: i ? 'Tên môn trùng ' + marker : 'Cơ sở dữ liệu ' + marker}}));
    await page.emulateMedia({ reducedMotion: reduced ? 'reduce' : 'no-preference' });
    await ownerLogin(page);
    await createLecturerWithSubjects(page, true, manualEmail, subjects, !reduced);
    const lecturer = await db.user.findUniqueOrThrow({where:{email:manualEmail}}); created.push(lecturer.id);
    expect(await db.lecturerSubject.count({where:{lecturerId:lecturer.id}})).toBe(2);
    await importLecturerSubjects(page, true, importEmail, subjects, !reduced);
    const imported = await db.user.findUniqueOrThrow({where:{email:importEmail}}); created.push(imported.id);
    expect(await db.lecturerSubject.findMany({where:{lecturerId:imported.id},select:{subjectId:true}})).toEqual([{subjectId:subjects[1].id}]);
    // Phân công môn thuộc app vận hành; kiểm lại UI bằng phiên TECHNICIAN riêng.
    const technician = await db.user.create({data:{email:technicianEmail,displayName:marker,role:'TECHNICIAN',passwordHash:await hash(ownerPassword)}}); created.push(technician.id);
    const app = await browser.newPage({baseURL:APP});
    try {
      await login(app, technicianEmail, ownerPassword); await openAccount(app, manualEmail);
      await app.getByRole('button',{name:'Phân công môn',exact:true}).click();
      await expect(app.getByRole('dialog').getByRole('checkbox',{checked:true})).toHaveCount(2);
      for (const subject of subjects.slice(0,2)) await expect(app.getByRole('dialog').locator('input[value="' + subject.id + '"]')).toBeChecked();
    } finally { await app.close(); }
  } finally {
    const ids = (await db.user.findMany({where:{email:{in:[manualEmail,importEmail,technicianEmail]}},select:{id:true}})).map(user=>user.id);
    await db.auditLog.deleteMany({where:{actorId:{in:ids}}});
    await db.user.deleteMany({where:{id:{in:ids}}});
    await db.subject.deleteMany({where:{id:{in:subjects.map(s=>s.id)}}});
  }
});
