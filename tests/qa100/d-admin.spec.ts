import { test, expect } from '@playwright/test';
import { authenticate, login, prefix } from './helpers';

test('D04 danh mục 33 học kỳ cố định, UI và API không tạo hoặc xóa', async ({ page, request }) => {
  const actor = await authenticate(request);
  const semesters = (await (await request.get(`${prefix}/semesters`)).json()).items;
  expect(semesters).toHaveLength(33);
  await login(page, 'admin@examai.local');
  await page.goto('/admin/semesters');
  await expect(page.locator('.admin-page-heading h2')).toHaveText('Học kỳ');
  await expect(page.getByRole('button', { name: /Tạo học kỳ|Thêm học kỳ|Xóa/ })).toHaveCount(0);
  const created = await request.post(`${prefix}/semesters`, { headers: actor.headers, data: { code: 'QA100-FORBIDDEN', academicYear: '2037-2038', name: 'Học kỳ không được phép thêm', startsAt: '2037-09-01T00:00:00.000Z', endsAt: '2038-01-15T00:00:00.000Z' } });
  expect.soft(created.status(), 'API phải từ chối tạo ngoài danh mục cố định').toBe(403);
  const unused = semesters.find((semester: { code: string }) => semester.code === 'HK1-2036-2037');
  expect(unused).toBeTruthy();
  const deleted = await request.delete(`${prefix}/semesters/${unused.id}`, { headers: actor.headers, data: { reason: 'QA kiểm tra khóa danh mục', confirmation: unused.code } });
  expect(deleted.status(), 'API phải từ chối xóa học kỳ cố định').toBe(403);
});

