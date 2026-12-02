import { expect, test, type Page } from '@playwright/test';

const path = '/admin/course-sections';
const searchBox = (page: Page) => page.getByRole('textbox', { name: 'Tìm mã hoặc tên lớp' });
const lastParams = (requests: string[]) => new URLSearchParams(requests.at(-1));

async function mockApi(page: Page) {
  const requests: string[] = [];
  await page.route('**/api/v1/**', async (route) => {
    const url = new URL(route.request().url());
    let body: unknown = { items: [], pagination: { total: 0, pageCount: 1, totalPages: 1 } };
    switch (url.pathname) {
      case '/api/v1/auth/me':
        body = { user: { id: 'technician', email: 'technician@example.test', displayName: 'Kỹ thuật viên', role: 'TECHNICIAN', mustChangePassword: false } };
        break;
      case '/api/v1/semesters':
        body = { items: [{ id: 's1', name: 'HK1' }] };
        break;
      case '/api/v1/subjects':
        body = { items: [] };
        break;
      case '/api/v1/users':
        body = { items: [], pagination: { totalPages: 1 } };
        break;
      case '/api/v1/course-sections':
        requests.push(url.search);
        body = { items: [], pagination: { total: url.searchParams.has('search') ? 1 : 2, pageCount: 1 } };
        break;
    }
    await route.fulfill({ json: body });
  });
  return requests;
}

test('1. Đổi học kỳ giữ chữ và lượt tìm đang chờ', async ({ page }) => {
  const requests = await mockApi(page);
  await page.goto(path);
  await expect(page.getByRole('heading', { name: 'Danh sách lớp học phần (2)' })).toBeVisible();
  // Đóng băng timer để đổi học kỳ chắc chắn xảy ra trong cửa sổ debounce.
  await page.clock.install();
  await page.clock.pauseAt(new Date());
  await searchBox(page).fill('ABC');
  await page.getByRole('combobox', { name: 'Học kỳ' }).selectOption('s1');
  await expect.poll(() => lastParams(requests).get('semesterId')).toBe('s1');
  await expect(searchBox(page)).toHaveValue('ABC');
  await page.clock.runFor(300);
  await expect(page.getByRole('heading', { name: 'Danh sách lớp học phần (1)' })).toBeVisible();
  await expect.poll(() => ({ semester: lastParams(requests).get('semesterId'), search: lastParams(requests).get('search') })).toEqual({ semester: 's1', search: 'ABC' });
});

test('2. Gõ tiếp sau lượt gửi không mất ký tự mới', async ({ page }) => {
  const requests = await mockApi(page);
  await page.goto(path);
  await searchBox(page).fill('AB');
  await expect.poll(() => lastParams(requests).get('search')).toBe('AB');
  await searchBox(page).pressSequentially('C');
  await expect(searchBox(page)).toHaveValue('ABC');
  await expect.poll(() => lastParams(requests).get('search')).toBe('ABC');
  await expect(searchBox(page)).toHaveValue('ABC');
});

test('3. Xóa lọc đồng bộ ô nhập và hủy lượt tìm đang chờ', async ({ page }) => {
  const requests = await mockApi(page);
  await page.goto(path);
  await page.getByRole('combobox', { name: 'Học kỳ' }).selectOption('s1');
  await searchBox(page).fill('ABC');
  await expect.poll(() => ({ semester: lastParams(requests).get('semesterId'), search: lastParams(requests).get('search') })).toEqual({ semester: 's1', search: 'ABC' });
  await page.clock.install();
  await page.clock.pauseAt(new Date());
  await searchBox(page).fill('PENDING');
  await page.getByRole('button', { name: 'Xóa lọc', exact: true }).first().click();
  await expect(searchBox(page)).toHaveValue('');
  await expect.poll(() => lastParams(requests).has('search')).toBe(false);
  const count = requests.length;
  await page.clock.runFor(500);
  expect(requests).toHaveLength(count);
  expect(lastParams(requests).has('semesterId')).toBe(false);
});

test('4. Back về từ khóa khác đồng bộ giá trị từ URL', async ({ page }) => {
  const requests = await mockApi(page);
  await page.goto(`${path}?search=OLD`);
  await expect(searchBox(page)).toHaveValue('OLD');
  // Điều hướng thật tạo mục lịch sử vì cập nhật bộ lọc dùng replace.
  await page.goto(path);
  await searchBox(page).fill('ABC');
  await expect.poll(() => lastParams(requests).get('search')).toBe('ABC');
  await page.goBack();
  await expect(page).toHaveURL(/search=OLD$/);
  await expect(searchBox(page)).toHaveValue('OLD');
  await expect.poll(() => lastParams(requests).get('search')).toBe('OLD');
});

test('5. Enter gửi trước mốc debounce 300 ms và không gửi lặp', async ({ page }) => {
  const requests = await mockApi(page);
  await page.goto(path);
  await expect(page.getByRole('heading', { name: 'Danh sách lớp học phần (2)' })).toBeVisible();
  await page.clock.install();
  await page.clock.pauseAt(new Date());
  await searchBox(page).fill('ABC');
  await page.clock.runFor(299);
  expect(lastParams(requests).has('search')).toBe(false);
  await searchBox(page).press('Enter');
  // Thời gian vẫn ở 299 ms: request này chỉ có thể đến từ Enter.
  await expect.poll(() => lastParams(requests).get('search')).toBe('ABC');
  const count = requests.length;
  await page.clock.runFor(301);
  expect(requests).toHaveLength(count);
});

test('6. Đổi hai bộ lọc trong cùng một nhịp không làm mất bộ lọc trước', async ({ page }) => {
  const requests = await mockApi(page);
  // Route đăng ký sau được ưu tiên: thêm một môn để có hai bộ lọc chọn được.
  await page.route('**/api/v1/subjects*', (route) => route.fulfill({ json: { items: [{ id: 'm1', code: 'M1', name: 'Môn một' }] } }));
  await page.goto(path);
  // Bộ lọc môn là combobox có tìm kiếm: mở danh sách để có dòng môn chọn được.
  await page.getByRole('button', { name: 'Lọc theo môn học', exact: true }).click();
  await expect(page.getByRole('option', { name: 'Môn một' })).toHaveCount(1);
  // Hai thay đổi phát liền nhau trong cùng một task, trước khi React render lại: thay đổi sau dựng từ snapshot cũ (subjectId rỗng).
  await page.evaluate(() => {
    const semester = [...document.querySelectorAll('label')].find((item) => item.textContent?.trim().startsWith('Học kỳ'))!.querySelector('select')!;
    (document.querySelector('[role="option"][data-subject-id="m1"]') as HTMLElement).click();
    semester.value = 's1';
    semester.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await expect(page).toHaveURL(/subjectId=m1/);
  await expect(page).toHaveURL(/semesterId=s1/);
  await expect.poll(() => ({ subject: lastParams(requests).get('subjectId'), semester: lastParams(requests).get('semesterId') })).toEqual({ subject: 'm1', semester: 's1' });
});
