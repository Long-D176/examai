import ExcelJS from '../../apps/api/node_modules/exceljs';
import { expect, type Page } from '@playwright/test';
import { chooseSubject } from '../subject-combobox';

export type LecturerSubjectFixture = { code: string; name: string };

export async function openLecturerSubjects(page: Page) {
  await page.getByRole('tab', { name: 'Đào tạo', exact: true }).click();
  await page.getByRole('button', { name: 'Sửa môn', exact: true }).click();
  return page.getByRole('dialog', { name: /^Môn phụ trách của/ });
}

/** Bốn biến thể ảnh cho mỗi trạng thái, dùng dữ liệu thật của test. */
export async function subjectScreenshots(page: Page, site: string, state: string) {
  for (const width of [1440, 390]) for (const theme of ['light', 'dark']) {
    await page.setViewportSize({ width, height: 1000 });
    await page.emulateMedia({ colorScheme: theme as 'light' | 'dark' });
    await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
    if (state === 'edit-row') await page.locator('.subject-edit').scrollIntoViewIfNeeded();
    await page.screenshot({ path: `test-results/lecturer-subjects-shots/${site}-${state}-${width}-${theme}.png`, fullPage: false, maskColor: '#7c8491', mask: [page.locator('input[type="password"], input[autocomplete="off"]')] });
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
}

export async function createLecturerWithSubjects(page: Page, owner: boolean, email: string, subjects: LecturerSubjectFixture[], screenshots = true) {
  await page.getByRole('button', { name: owner ? 'Tạo tài khoản' : 'Thêm tài khoản', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: owner ? 'Tạo tài khoản' : 'Thêm tài khoản', exact: true });
  if (owner) await dialog.getByRole('radio', { name: 'Giảng viên', exact: true }).check();
  else await dialog.getByRole('combobox', { name: 'Vai trò', exact: true }).selectOption('LECTURER');
  await dialog.getByLabel('Họ tên', { exact: true }).fill('Giảng viên môn phụ trách');
  await dialog.getByLabel('Email', { exact: true }).fill(email);
  await dialog.getByLabel(owner ? 'Mật khẩu tạm' : 'Mật khẩu khởi tạo').fill('SubjectTest123!');
  // Tìm không dấu, Enter chọn đúng một môn và tuyệt đối không submit form.
  const search = dialog.getByRole('searchbox');
  await search.fill(subjects[0].code); await search.press('Enter');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('button', { name: `Bỏ môn ${subjects[0].code}` })).toBeVisible();
  // Đổi vai trò phải xóa lựa chọn cũ ở cả hai form.
  if (owner) await dialog.getByRole('radio', { name: 'Thí sinh', exact: true }).check();
  else await dialog.getByRole('combobox', { name: 'Vai trò', exact: true }).selectOption('STUDENT');
  await expect(dialog.locator('.subject-picker')).toHaveCount(0);
  if (owner) await dialog.getByRole('radio', { name: 'Giảng viên', exact: true }).check();
  else await dialog.getByRole('combobox', { name: 'Vai trò', exact: true }).selectOption('LECTURER');
  await expect(dialog.getByText('Đã chọn 0 môn', { exact: true })).toBeVisible();
  await search.fill(subjects[0].code); await search.press('Enter');
  await search.fill(subjects[1].code); await search.press('Enter'); await search.fill(subjects[0].code.slice(0, -1));
  await expect(dialog.getByText('Đã chọn 2 môn', { exact: true })).toBeVisible();
  if (screenshots) {
    // Native dialog nằm ở top layer; để trống ô thay vì chỉ dựa vào lớp mask của trình duyệt.
    await dialog.getByLabel(owner ? 'Mật khẩu tạm' : 'Mật khẩu khởi tạo').fill('');
    await subjectScreenshots(page, owner ? 'owner' : 'admin', 'create');
    await dialog.getByLabel(owner ? 'Mật khẩu tạm' : 'Mật khẩu khởi tạo').fill('SubjectTest123!');
  }
  await dialog.getByRole('button', { name: owner ? 'Tạo Giảng viên' : 'Tạo giảng viên', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('status').filter({ hasText: /gán 2 môn/ })).toBeVisible();
}

export async function importLecturerSubjects(page: Page, owner: boolean, email: string, subjects: LecturerSubjectFixture[], screenshots = true) {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Giảng viên');
  sheet.addRow(['Họ và tên', 'Email', 'Vai trò', 'Tên môn học (bắt buộc)']);
  sheet.addRow(['Giảng viên nhập môn', email, 'Giảng viên', `${subjects[1].name}; UNKNOWN-SUBJECT`]);
  const buffer = Buffer.from(await workbook.xlsx.writeBuffer());
  await page.getByRole('button', { name: 'Nhập danh sách', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Nhập danh sách tài khoản', exact: true });
  await dialog.getByLabel('Tệp danh sách').setInputFiles({ name: 'giang-vien.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer });
  await dialog.getByRole('button', { name: 'Xem trước', exact: true }).click();
  await expect(dialog.getByRole('alert').filter({ hasText: 'môn trùng tên' })).toBeVisible();
  await expect(dialog.getByText(/Các môn này sẽ bỏ qua/)).toContainText('UNKNOWN-SUBJECT');
  const commit = dialog.getByRole('button', { name: 'Nhập 1 giảng viên', exact: true });
  await expect(commit).toBeDisabled();
  if (screenshots) await subjectScreenshots(page, owner ? 'owner' : 'admin', 'preview-warning');
  await dialog.getByRole('button', { name: 'Sửa môn dòng 2', exact: true }).click();
  const editor = dialog.locator('.subject-edit');
  await chooseSubject(editor.getByRole('button', { name: /^Chọn môn cho/ }), { label: subjects[1].code });
  await expect(editor.getByRole('button', { name: /^Chọn môn cho/ })).toContainText(subjects[1].name);
  await editor.getByRole('searchbox').fill(subjects[0].code.slice(0, -1));
  if (screenshots) await subjectScreenshots(page, owner ? 'owner' : 'admin', 'edit-row');
  const response = page.waitForResponse(response => response.url().endsWith('/import/preview') && response.request().method() === 'POST');
  await editor.getByRole('button', { name: 'Xong', exact: true }).click();
  await response;
  await expect(editor).toHaveCount(0); await expect(commit).toBeEnabled();
  await commit.click();
  await expect(dialog.getByRole('status')).toContainText('gán 1 môn cho 1 giảng viên');
  const download = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Tải tệp mật khẩu (1)' }).click();
  expect((await download).suggestedFilename()).toMatch(/mat-khau-ban-dau/);
  await dialog.getByRole('button', { name: 'Đóng', exact: true }).last().click();
}
