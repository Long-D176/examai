import { expect, test, type Page } from '@playwright/test';
import type { MySection } from '../../apps/web/src/pages/student/MyCourseSections';

const path = '/student/classes';
const dsa = 'Cấu trúc dữ liệu và giải thuật';
const enrollment = (id: string, subject: string, name: string, semester: string, status = 'ENROLLED'): MySection => ({
  status, section: { id, code: id.toUpperCase(), name: `Lớp ${id}`, subject: { id: subject, code: subject.toUpperCase(), name }, semester: { id: semester, name: semester.toUpperCase() }, lecturer: { displayName: 'Giảng viên demo' } },
});
const items = [
  enrollment('dsa-1', 'dsa', dsa, 'hk1'),
  enrollment('db-0', 'db', 'Cơ sở dữ liệu', 'hk0', 'COMPLETED'),
  enrollment('net-0', 'net', 'Mạng máy tính', 'hk0', 'COMPLETED'),
  enrollment('net-1', 'net', 'Mạng máy tính', 'hk1'),
  enrollment('net-r', 'net', 'Mạng máy tính', 'hk1', 'WITHDRAWN'),
  enrollment('elec-1', 'elec', 'Điện tử', 'hk1'),
  enrollment('dup-a', 'dup-a', 'Môn trùng tên', 'hk1'),
  enrollment('dup-b', 'dup-b', 'Môn trùng tên', 'hk1'),
];
const trigger = (page: Page) => page.getByRole('button', { name: /^Môn học / });
const search = (page: Page) => page.getByRole('combobox', { name: 'Tìm môn học' });
const semester = (page: Page) => page.getByRole('combobox', { name: 'Học kỳ', exact: true });
const status = (page: Page) => page.getByRole('combobox', { name: 'Trạng thái', exact: true });
const rows = (page: Page) => page.locator('.my-section-list .my-section-item');
const options = (page: Page) => page.getByRole('listbox', { name: 'Môn học' }).getByRole('option');

async function mockApi(page: Page, data = items) {
  await page.route('**/api/v1/**', async route => {
    const url = new URL(route.request().url());
    let body: unknown = { items: [] };
    if (url.pathname === '/api/v1/auth/me') body = { user: { id: 'student', email: 'student@example.test', displayName: 'Thí sinh demo', role: 'STUDENT', mustChangePassword: false } };
    if (url.pathname === '/api/v1/my/course-sections') body = { items: data };
    // Exams and all auxiliary API calls remain local mocks; never fall through to a real backend.
    await route.fulfill({ json: body });
  });
}
async function open(page: Page, query = '', data = items) {
  await mockApi(page, data);
  await page.goto(path + query);
  await expect(page.getByRole('heading', { name: 'Lớp học phần của tôi', exact: true, level: 2 })).toBeVisible();
  if (data.length) await expect(semester(page).locator('option')).toHaveCount(new Set(data.map(x => x.section.semester.id)).size + 1);
  else await expect(page.getByText('Chưa có lớp học phần', { exact: true })).toBeVisible();
}
async function choose(page: Page, name: string) {
  await trigger(page).click();
  await page.getByRole('option', { name, exact: true }).click();
}
async function filters(page: Page, sem: string, sub: string, state: string, name: string) {
  await expect(semester(page)).toHaveValue(sem);
  await expect(status(page)).toHaveValue(state);
  await expect(trigger(page)).toHaveText(name);
  await expect.poll(() => {
    const p = new URL(page.url()).searchParams;
    return [p.get('semester') ?? '', p.get('subject') ?? '', p.get('status') ?? 'ENROLLED'];
  }).toEqual([sem, sub, state]);
}

test('01: HK1 + hoàn thành → chọn môn đang học hiện ngay; reload/back/forward đồng bộ', async ({ page }) => {
  await open(page, '?semester=hk1&status=COMPLETED');
  await expect(page.getByText('Không có lớp học phần phù hợp.', { exact: false })).toBeVisible();
  await choose(page, dsa);
  await filters(page, 'hk1', 'dsa', 'ENROLLED', dsa);
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page)).toHaveText([/DSA-1/]);
  await page.reload();
  await filters(page, 'hk1', 'dsa', 'ENROLLED', dsa);
  await expect(rows(page)).toHaveText([/DSA-1/]);
  await page.goBack();
  await filters(page, 'hk1', '', 'COMPLETED', 'Tất cả');
  await page.goForward();
  await filters(page, 'hk1', 'dsa', 'ENROLLED', dsa);
  await expect(rows(page)).toHaveText([/DSA-1/]);
});

test('02: nhiều đăng ký — ưu tiên học kỳ trước trạng thái, giữ cả hai nếu khớp', async ({ page }) => {
  await open(page, '?semester=hk1&status=COMPLETED');
  await choose(page, 'Mạng máy tính');
  await filters(page, 'hk1', 'net', 'ENROLLED', 'Mạng máy tính');
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page)).toHaveText([/NET-1/]);
  await status(page).selectOption('WITHDRAWN');
  await choose(page, 'Mạng máy tính');
  await filters(page, 'hk1', 'net', 'WITHDRAWN', 'Mạng máy tính');
  await expect(rows(page)).toHaveText([/NET-R/]);
  await semester(page).selectOption('');
  await status(page).selectOption('COMPLETED');
  await choose(page, 'Mạng máy tính');
  await filters(page, '', 'net', 'COMPLETED', 'Mạng máy tính');
  await expect(rows(page)).toHaveText([/NET-0/]);
});

test('03: môn không có trong học kỳ — bỏ học kỳ, giữ trạng thái nếu có', async ({ page }) => {
  await open(page, '?semester=hk1&status=COMPLETED');
  await choose(page, 'Cơ sở dữ liệu');
  await filters(page, '', 'db', 'COMPLETED', 'Cơ sở dữ liệu');
  await expect(rows(page)).toHaveText([/DB-0/]);
});

test('04: tìm không dấu/hoa thường/đ-d, không kết quả và chọn Tất cả', async ({ page }) => {
  await open(page);
  await trigger(page).click();
  await search(page).fill('cau truc');
  await expect(options(page)).toHaveAccessibleName(dsa);
  await search(page).fill('CAU TRUC');
  await expect(options(page)).toHaveAccessibleName(dsa);
  await search(page).fill('DIEN TU');
  await expect(options(page)).toHaveAccessibleName('Điện tử');
  await search(page).fill('khong-co-mon-xyz');
  await expect(options(page)).toHaveCount(0);
  await expect(page.getByText('Không tìm thấy môn phù hợp.', { exact: true })).toBeVisible();
  await search(page).press('ArrowDown');
  await search(page).press('Enter');
  await expect(search(page)).toBeVisible();
  await search(page).fill('cau truc');
  await search(page).press('Enter');
  await filters(page, '', 'dsa', 'ENROLLED', dsa);
  await choose(page, 'Tất cả');
  await filters(page, '', '', 'ENROLLED', 'Tất cả');
  await expect(rows(page)).toHaveCount(5);
});

test('05: mũi tên/Enter, Escape trả focus, click ngoài và Tab đóng popup', async ({ page }) => {
  await open(page);
  await trigger(page).focus();
  await trigger(page).press('Enter');
  await expect(search(page)).toBeFocused();
  await search(page).press('ArrowDown');
  await search(page).press('ArrowDown');
  await search(page).press('ArrowUp');
  await search(page).press('Enter');
  await filters(page, '', 'dsa', 'ENROLLED', dsa);
  await expect(trigger(page)).toBeFocused();
  await trigger(page).click();
  await search(page).press('Escape');
  await expect(search(page)).toHaveCount(0);
  await expect(trigger(page)).toBeFocused();
  await trigger(page).click();
  await page.getByRole('heading', { name: 'Lớp học phần của tôi', exact: true }).click();
  await expect(search(page)).toHaveCount(0);
  await trigger(page).click();
  await search(page).press('Tab');
  await expect(search(page)).toHaveCount(0);
  await expect(status(page)).toBeFocused();
});

test('06: Xóa lọc xóa cả selected và đồng bộ lại URL', async ({ page }) => {
  await open(page, '?semester=hk0&subject=dsa&status=WITHDRAWN&selected=dsa-1');
  await page.getByRole('button', { name: 'Xóa lọc', exact: true }).click();
  await filters(page, '', '', 'ENROLLED', 'Tất cả');
  await expect(page).toHaveURL(new RegExp(`${path}$`));
  await expect(rows(page)).toHaveCount(5);
});

test('07: môn trùng tên vẫn lọc độc lập theo ID', async ({ page }) => {
  await open(page);
  await trigger(page).click();
  await search(page).fill('mon trung ten');
  await expect(options(page).nth(0)).toHaveAccessibleName('Môn trùng tên (DUP-A)');
  await expect(options(page).nth(1)).toHaveAccessibleName('Môn trùng tên (DUP-B)');
  await options(page).nth(1).click();
  await filters(page, '', 'dup-b', 'ENROLLED', 'Môn trùng tên (DUP-B)');
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page)).toHaveText([/DUP-B/]);
  await choose(page, 'Môn trùng tên (DUP-A)');
  await filters(page, '', 'dup-a', 'ENROLLED', 'Môn trùng tên (DUP-A)');
  await expect(rows(page)).toHaveText([/DUP-A/]);
});

test('08: đăng ký rỗng vẫn tìm/đóng/chọn Tất cả an toàn', async ({ page }) => {
  await open(page, '', []);
  await trigger(page).click();
  await expect(options(page)).toHaveText(['Tất cả']);
  await search(page).fill('cau truc');
  await expect(page.getByText('Không tìm thấy môn phù hợp.')).toBeVisible();
  await search(page).press('Escape');
  await choose(page, 'Tất cả');
  await expect(page.getByText('Chưa có lớp học phần', { exact: true })).toBeVisible();
});

test('09: môn / học kỳ không tồn tại trên URL được bỏ qua', async ({ page }) => {
  await open(page, '?semester=deleted-semester&subject=deleted-subject');
  await expect(trigger(page)).toHaveText('Tất cả');
  await expect(semester(page)).toHaveValue('');
  await expect(rows(page)).toHaveCount(5);
});

for (const theme of ['light', 'dark'] as const) {
  test(`10: 390x844 ${theme} — popup không tràn/cắt và cuộn tới môn cuối`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ colorScheme: theme });
    await page.addInitScript(value => localStorage.setItem('examai-theme', value), theme);
    const many = [...items, ...Array.from({ length: 20 }, (_, i) => enrollment(`extra-${i}`, `extra-${i}`, `Môn bổ sung ${i} với tên dài để kiểm tra xuống dòng và giới hạn popup`, 'hk1'))];
    await open(page, '', many);
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    await trigger(page).click();
    await expect(search(page)).toBeFocused();
    const geometry = await page.locator('.subject-filter-popup').evaluate(el => {
      const r = el.getBoundingClientRect();
      const points = [[r.left + 12, r.top + 12], [r.right - 12, r.bottom - 12]];
      return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: innerWidth, height: innerHeight,
        scrollWidth: document.documentElement.scrollWidth,
        unobscured: points.every(([x, y]) => el.contains(document.elementFromPoint(x, y))) };
    });
    expect.soft(geometry.left).toBeGreaterThanOrEqual(0);
    expect.soft(geometry.right).toBeLessThanOrEqual(geometry.width);
    expect.soft(geometry.scrollWidth).toBeLessThanOrEqual(geometry.width);
    expect.soft(geometry.top).toBeGreaterThanOrEqual(0);
    expect.soft(geometry.bottom).toBeLessThanOrEqual(geometry.height);
    expect.soft(geometry.unobscured).toBe(true);
    const count = await options(page).count();
    for (let i = 0; i < count; i++) await search(page).press('ArrowDown');
    const last = options(page).last();
    await expect(last).toBeInViewport();
    await search(page).press('Enter');
    await expect(rows(page)).toHaveText([/EXTRA-19/]);
  });
}
