import { chooseSubject } from '../subject-combobox';
import { expect, test, type Page } from '@playwright/test';

const trigger = (page: Page) => page.getByRole('button', { name: /^Bộ lọc/ });
async function mockApi(page: Page) {
  const requests: URLSearchParams[] = [];
  await page.route('**/api/v1/**', async route => {
    const url = new URL(route.request().url());
    let body: unknown = { items: [] };
    const subjects = [{ id: 'subject', code: 'ANH1', name: 'Tiếng Anh 1' }, ...Array.from({ length: 24 }, (_, i) => ({ id: `subject-${i}`, code: `MH${i}`, name: `Môn học tổng hợp ${i + 1}` }))];
    if (url.pathname === '/api/v1/auth/me') body = { user: { id: 'lecturer', role: 'LECTURER', email: 'gv@example.test', displayName: 'Giảng viên demo', canReviewQuestions: true } };
    if (url.pathname === '/api/v1/notifications/unread-count') body = { count: 0 };
    if (url.pathname === '/api/v1/questions') {
      requests.push(url.searchParams);
      body = {
        subjects, items: [{ id: 'q1', ownerId: 'lecturer', owner: { id: 'lecturer', displayName: 'Giảng viên demo' }, subjectId: 'subject', content: 'Câu hỏi dùng để kiểm thử bộ lọc', difficulty: 'EASY', status: 'PENDING', options: [] }],
        pagination: { page: Number(url.searchParams.get('page')), limit: 25, total: 50, pageCount: 2 }, summary: { total: 50, byStatus: {} }, qualityCounts: { MISSING_IMAGE: 1 },
      };
    }
    if (url.pathname === '/api/v1/subjects') body = { items: subjects };
    if (url.pathname === '/api/v1/classes') {
      requests.push(url.searchParams);
      const current = Number(url.searchParams.get('page'));
      const filtered = !!url.searchParams.get('search') || !!url.searchParams.get('subjectId') || !!url.searchParams.get('semesterId');
      body = { items: Array.from({ length: filtered ? 1 : current === 1 ? 10 : 2 }, (_, i) => ({ id: `class-${current}-${i}`, code: `L${current}-${i}`, name: `Lớp ${current}-${i}`, subjectId: 'subject', subject: subjects[0], _count: { members: 0 } })), pagination: { page: current, limit: 10, total: filtered ? 1 : 12, pageCount: filtered ? 1 : 2 } };
    }
    if (url.pathname === '/api/v1/semesters') body = { items: [{ id: 'semester', name: 'Học kỳ 1' }] };
    await route.fulfill({ json: body });
  });
  return requests;
}

test('lọc, chip, URL, debounce và xóa lựa chọn duyệt khi đổi bộ lọc', async ({ page }) => {
  const requests = await mockApi(page);
  await page.goto('/lecturer/questions?subjectId=subject&status=PENDING');
  await expect(trigger(page)).toHaveText('Bộ lọc · 2');
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Trang sau', exact: true }).click();
  await page.getByRole('checkbox').check();
  await trigger(page).click();
  const author = page.getByRole('searchbox', { name: 'Tên giảng viên' });
  await expect(author).toBeFocused();
  await author.fill('Nguyễn');
  await expect(page.getByRole('checkbox')).not.toBeChecked();
  await expect.poll(() => requests.at(-1)?.get('author')).toBe('Nguyễn');
  expect(requests.at(-1)?.get('page')).toBe('1');
  await page.getByLabel('Lọc theo độ khó').selectOption('HARD');
  await page.getByLabel('Lọc theo chất lượng').selectOption('MISSING_IMAGE');
  await page.getByRole('button', { name: 'Xong', exact: true }).click();
  await expect(trigger(page)).toBeFocused();
  await expect(trigger(page)).toHaveText('Bộ lọc · 5');
  await page.getByRole('button', { name: 'Bỏ lọc môn', exact: true }).click();
  await expect(page).not.toHaveURL(/subjectId=/);
  await expect(page).toHaveURL(/status=PENDING/);
  await trigger(page).click();
  await page.getByRole('button', { name: 'Xóa bộ lọc', exact: true }).click();
  await expect(page.getByLabel('Lọc theo môn')).toHaveText('Tất cả môn học');
  for (const name of ['trạng thái', 'độ khó', 'chất lượng']) await expect(page.getByLabel(`Lọc theo ${name}`)).toHaveValue('ALL');
  await expect(author).toBeEmpty();
  await expect.poll(() => requests.at(-1)?.get('author')).toBe('');
  await page.keyboard.press('Escape');
  await expect(trigger(page)).toBeFocused();
  await expect(trigger(page)).toHaveText('Bộ lọc');
  await expect(page.locator('.question-filter-chip')).toHaveCount(0);
  await expect(page).not.toHaveURL(/subjectId=|status=/);
});

for (const width of [1280, 390]) for (const theme of ['light', 'dark']) {
  test(`popover và focus ${width}px, giao diện ${theme}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await mockApi(page);
    await page.goto('/lecturer/questions');
    await page.evaluate(theme => document.documentElement.setAttribute('data-theme', theme), theme);
    await trigger(page).click();
    const dialog = page.getByRole('dialog', { name: 'Bộ lọc câu hỏi' });
    await expect(dialog).toBeVisible();
    await expect(trigger(page)).toHaveAttribute('aria-expanded', 'true');
    await expect(trigger(page)).toHaveAttribute('aria-controls', 'question-filter-panel');
    await expect(page.getByLabel('Tên giảng viên')).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(dialog.getByRole('button', { name: 'Xong', exact: true })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(page.getByLabel('Tên giảng viên')).toBeFocused();
    const box = (await dialog.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(width);
    if (width <= 640) expect(box.y + box.height).toBeCloseTo(900, 0);
    await page.getByLabel('Lọc theo môn').click();
    const popup = page.locator('.subject-combobox-popup');
    await expect(popup).toBeVisible();
    await expect(page.getByRole('combobox', { name: 'Tìm môn học' })).toBeFocused();
    const popupBox = (await popup.boundingBox())!;
    expect(popupBox.x).toBeGreaterThanOrEqual(0);
    expect(popupBox.x + popupBox.width).toBeLessThanOrEqual(width);
    expect(popupBox.y + popupBox.height).toBeLessThanOrEqual(900);
    expect(await popup.evaluate(el => { const r = el.getBoundingClientRect(); return el.contains(document.elementFromPoint(r.x + 10, r.bottom - 10)); })).toBe(true);
    await page.screenshot({ path: `output/subject-search/${width}-${theme}.png`, fullPage: true });
    await page.keyboard.press('Escape');
    await expect(popup).toHaveCount(0);
    await expect(dialog).toBeVisible();
    await page.mouse.click(width - 10, 100);
    await expect(dialog).toHaveCount(0);
    await expect(trigger(page)).toBeFocused();
    await expect(trigger(page)).toHaveAttribute('aria-expanded', 'false');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });
}

test('lớp được phân công: 10 lớp mỗi trang, quay về trang 1 khi đổi từng bộ lọc', async ({ page }) => {
  const requests = await mockApi(page);
  await page.goto('/lecturer/classes');
  await expect(page.locator('.class-entry')).toHaveCount(10);
  await expect(page.locator('.class-master .admin-pagination')).toContainText('12 lớp · trang 1/2');
  expect(requests.at(-1)?.get('limit')).toBe('10');
  for (const filter of ['search', 'subject', 'semester']) {
    await page.getByRole('button', { name: 'Trang lớp sau', exact: true }).click();
    await expect(page.locator('.class-entry')).toHaveCount(2);
    if (filter === 'search') await page.getByLabel('Tìm lớp học phần').fill('Lớp');
    if (filter === 'subject') await chooseSubject(page.getByLabel('Lọc lớp theo môn'), { id: 'subject' });
    if (filter === 'semester') await page.getByLabel('Lọc lớp theo học kỳ').selectOption('semester');
    await expect.poll(() => requests.at(-1)?.get('page')).toBe('1');
    await expect(page.locator('.class-master .admin-pagination')).toHaveCount(0);
    await page.getByLabel('Tìm lớp học phần').fill('');
    await chooseSubject(page.getByLabel('Lọc lớp theo môn'), { id: 'ALL' });
    await page.getByLabel('Lọc lớp theo học kỳ').selectOption('ALL');
    await expect(page.locator('.class-entry')).toHaveCount(10);
  }
});
