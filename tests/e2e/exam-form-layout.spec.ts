import { expect, test } from '@playwright/test';
import { login } from './helpers';

test('form tạo kỳ thi gọn và các trường được căn theo hàng', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await login(page, 'admin@examai.local');
  await page.goto('/admin/exams?create=1');
  await expect(page.getByRole('heading', { name: 'Tạo kỳ thi tập trung' })).toBeVisible();
  // Loại kỳ thi do vai trò quyết định, nên form không hỏi lại; chỉ khung tóm tắt hiển thị nó.
  await expect(page.locator('form.exam-create-form').getByText('Loại kỳ thi', { exact: true })).toHaveCount(0);
  await expect(page.getByText('Thí sinh cùng làm trong một khung giờ mở và đóng')).toHaveCount(0);
  await expect(page.getByText('Mỗi thí sinh có thời lượng riêng sau khi bắt đầu')).toHaveCount(0);

  const form = page.locator('form.exam-create-form');
  const picker = page.getByRole('radiogroup', { name: 'Lịch thi' });
  const central = picker.getByRole('radio', { name: 'Thi đồng loạt', exact: true }).locator('..');
  const longTerm = picker.getByRole('radio', { name: 'Thi linh hoạt', exact: true }).locator('..');
  const [formBox, pickerBox, centralBox, longTermBox] = await Promise.all([
    form.boundingBox(),
    picker.boundingBox(),
    central.boundingBox(),
    longTerm.boundingBox(),
  ]);

  expect(formBox).not.toBeNull();
  expect(pickerBox).not.toBeNull();
  expect(centralBox).not.toBeNull();
  expect(longTermBox).not.toBeNull();
  expect(pickerBox!.width).toBeLessThanOrEqual(formBox!.width);
  expect(Math.abs(centralBox!.y - longTermBox!.y)).toBeLessThan(2);
  expect(Math.abs(centralBox!.height - longTermBox!.height)).toBeLessThan(2);
  // Ô chỉ một dòng chữ nên phải gọn, không để khoảng trống thừa.
  expect(centralBox!.height).toBeLessThanOrEqual(56);
  // Hai ô lịch thi thẳng cột với ô "Tên kỳ thi" và "Môn học" bên dưới.
  const titleControl = form.locator('.field').filter({ has: page.getByText('Tên kỳ thi', { exact: true }) }).locator('input').first();
  const subjectControl = form.locator('.field').filter({ has: page.getByText('Môn học', { exact: true }) }).locator('.subject-filter-trigger').first();
  const [titleBox, subjectBox] = await Promise.all([titleControl.boundingBox(), subjectControl.boundingBox()]);
  expect(Math.abs(centralBox!.x - titleBox!.x)).toBeLessThan(2);
  expect(Math.abs(centralBox!.width - titleBox!.width)).toBeLessThan(2);
  expect(Math.abs(longTermBox!.x - subjectBox!.x)).toBeLessThan(2);
  expect(Math.abs(longTermBox!.width - subjectBox!.width)).toBeLessThan(2);

  for (const [leftLabel, rightLabel] of [
    ['Tên kỳ thi', 'Môn học'],
    ['Học kỳ', 'Mở lúc'],
    ['Đóng lúc', 'Thời lượng (phút)'],
  ] as const) {
    const fieldControl = (label: string) =>
      form
        .locator('.field')
        .filter({ has: page.getByText(label, { exact: true }) })
        .locator('input:not([type="hidden"]):not(.scb-validation), select, .subject-filter-trigger')
        .first();
    const [leftBox, rightBox] = await Promise.all([
      fieldControl(leftLabel).boundingBox(),
      fieldControl(rightLabel).boundingBox(),
    ]);
    expect(leftBox).not.toBeNull();
    expect(rightBox).not.toBeNull();
    expect(Math.abs(leftBox!.y - rightBox!.y)).toBeLessThan(2);
  }
});
