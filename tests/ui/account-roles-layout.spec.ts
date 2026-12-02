import { expect, test, type Page } from '@playwright/test';

const subjects = [
  { id: 'database', code: 'CSDL', name: 'Cơ sở dữ liệu' },
  { id: 'networks', code: 'MMT', name: 'Mạng máy tính' },
  { id: 'programming', code: 'LT', name: 'Lập trình hướng đối tượng' },
];
const classes = [
  { id: 'db-01', code: 'CSDL-01', name: 'Cơ sở dữ liệu 01', term: 'Học kỳ 1 · 2026–2027', subject: subjects[0] },
  { id: 'db-02', code: 'CSDL-02', name: 'Cơ sở dữ liệu 02', term: 'Học kỳ 1 · 2026–2027', subject: subjects[0] },
];
const users = [
  { id: 'lecturer', displayName: 'Nguyễn Thị Lan', email: 'lan@example.test', role: 'LECTURER', subjectCount: 3, sectionCount: 3, canReviewQuestions: true, status: 'ACTIVE' },
  { id: 'new-lecturer', displayName: 'Trần Đức Minh', email: 'minh@example.test', role: 'LECTURER', subjectCount: 0, sectionCount: 0, canReviewQuestions: false, status: 'ACTIVE' },
  { id: 'third-lecturer', displayName: 'Phạm Thu Hà', email: 'ha@example.test', role: 'LECTURER', subjectCount: 1, sectionCount: 1, canReviewQuestions: false, status: 'LOCKED' },
  { id: 'student', displayName: 'Lê Hoàng Anh', email: 'anh@example.test', role: 'STUDENT', studentCode: 'SV26AI001', sectionCount: 2, status: 'ACTIVE' },
  { id: 'technician', displayName: 'Vũ Thanh Tâm', email: 'tam@example.test', role: 'TECHNICIAN', status: 'ACTIVE' },
];
const assignedClasses = [...classes, { id: 'mmt-01', code: 'MMT-01', name: 'Mạng máy tính 01', term: classes[0].term, subject: subjects[1] }];

async function mockApi(page: Page) {
  const accounts = structuredClone(users);
  const requests: string[] = [];
  await page.route('**/api/v1/**', async (route) => {
    const request = route.request();
    const { pathname, searchParams } = new URL(request.url());
    const search = searchParams.get('search')?.toLowerCase();
    const role = searchParams.get('role');
    const items = accounts.filter((user) => (!role || user.role === role) && (!search || user.email.includes(search)));
    let json: unknown = { items: [] };
    if (pathname.endsWith('/auth/me')) json = { user: accounts[4] };
    if (pathname.endsWith('/subjects')) json = { items: subjects };
    if (pathname.endsWith('/classes')) json = { items: assignedClasses };
    if (pathname.endsWith('/users')) json = { items, pagination: { page: 1, pageSize: 10, total: items.length, totalPages: 1 } };
    if (pathname.endsWith('/detail')) {
      const user = accounts.find(({ id }) => pathname === `/api/v1/users/${id}/detail`);
      json = {
        ...user,
        createdAt: '2026-08-01T00:00:00Z',
        subjectAssignments: user?.id === 'lecturer' ? subjects.map((subject) => ({ subject })) : [],
        lecturedClasses: user?.id === 'lecturer' ? assignedClasses : [],
        studentProfile: user?.id === 'student' ? { studentCode: user.studentCode } : null,
        memberships: user?.id === 'student' ? classes.map((item) => ({ class: item })) : [],
      };
    }
    if (pathname === '/api/v1/users/lecturer' && request.method() === 'PATCH') {
      const { canReviewQuestions } = request.postDataJSON();
      requests.push(`review=${canReviewQuestions}`);
      accounts[0].canReviewQuestions = canReviewQuestions;
      json = accounts[0];
    }
    await route.fulfill({ json });
  });
  return requests;
}

async function inspectLayout(page: Page, state: string) {
  for (const theme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: theme });
    await page.evaluate((value) => { document.documentElement.dataset.theme = value; }, theme);
    for (const width of [1440, 1024, 768, 390, 320]) {
      await page.setViewportSize({ width, height: 950 });
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      if (width <= 390) {
        const control = state === 'lecturer-bulk'
          ? page.getByRole('button', { name: 'Cấp quyền duyệt' })
          : page.getByRole('tab', { name: 'Thông tin chung' });
        const box = await control.boundingBox();
        expect(box?.height).toBeGreaterThanOrEqual(44);
        expect(box!.x + box!.width).toBeLessThanOrEqual(width);
      }
      if (process.env.ACCOUNT_ROLES_SHOTS === '1' && [1440, 390].includes(width)) {
        await page.evaluate(() => document.fonts.ready);
        await page.screenshot({ path: `scripts/codex-account-roles/shots/${state}-${width}-${theme}.png`, animations: 'disabled', fullPage: true });
      }
    }
  }
}

for (const [index, label, expected] of [
  [0, 'lecturer-training', 'Môn phụ trách (3)'],
  [1, 'lecturer-no-subject', 'Môn phụ trách (0)'],
  [3, 'student-training', 'Lớp học phần đang học (2)'],
  [4, 'technician', 'Vai trò'],
] as const) {
  test(`Tài khoản A + B · ${label} · API giả`, async ({ page }) => {
    await mockApi(page);
    await page.goto(`/admin/users?${new URLSearchParams({ search: users[index].email, tab: 'training' })}`);
    const panel = page.getByRole('tabpanel');
    await expect(panel.getByText(expected, { exact: true })).toBeVisible();
    await expect(page.getByRole('tab')).toHaveCount(index === 4 ? 2 : 3);
    if (index === 1) {
      await expect(page.getByRole('switch')).toBeDisabled();
      await expect(page.getByRole('button', { name: 'Gán thêm lớp' })).toBeDisabled();
    }
    await inspectLayout(page, label);
  });
}

test('Tài khoản A + B · thanh hàng loạt · API giả', async ({ page }) => {
  await mockApi(page);
  await page.goto('/admin/users?role=LECTURER');
  await page.getByRole('checkbox', { name: 'Chọn Nguyễn Thị Lan' }).press('Space');
  await page.getByRole('checkbox', { name: 'Chọn Trần Đức Minh' }).check();
  await expect(page.getByText('Đã chọn 2 giảng viên')).toBeVisible();
  await expect(page.locator('.account-list-item').filter({ hasText: 'lan@example.test' })).toContainText('3 môn · 3 lớp');
  await expect(page.locator('.account-list-item')).not.toContainText(['CSDL', 'MMT', 'LT']);
  await inspectLayout(page, 'lecturer-bulk');
  await page.getByRole('combobox', { name: 'Lọc theo vai trò' }).selectOption('STUDENT');
  await expect(page.getByText('Đã chọn 2 giảng viên')).toHaveCount(0);
  await expect(page.getByRole('combobox', { name: 'Lọc theo lớp' })).toBeVisible();
  await expect(page.locator('.account-list-item')).toContainText('SV26AI001 · 2 lớp');
});

test('công tắc đổi màu và giữ vị trí núm khi giảm chuyển động · API giả', async ({ page }) => {
  await mockApi(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/admin/users?search=lan%40example.test&tab=training');
  const control = page.getByRole('switch', { name: 'Quyền duyệt câu hỏi' });
  await expect(control).toHaveAttribute('aria-checked', 'true');
  expect(await control.locator('span').evaluate((node) => getComputedStyle(node, '::before').transform)).toBe('none');
});

test('bàn phím chuyển tab, xác nhận và bật quyền duyệt · API giả', async ({ page }) => {
  const requests = await mockApi(page);
  await page.goto('/admin/users');
  await page.locator('.account-list-item').filter({ hasText: users[0].email }).click();
  const general = page.getByRole('tab', { name: 'Thông tin chung' });
  await general.press('ArrowRight');
  await expect(page.getByRole('tab', { name: 'Đào tạo', exact: true })).toBeFocused();
  const control = page.getByRole('switch', { name: 'Quyền duyệt câu hỏi' });
  await expect(control).toHaveAttribute('aria-checked', 'true');
  await control.press('Space');
  const confirmation = page.getByRole('dialog', { name: 'Thu quyền duyệt câu hỏi?' });
  await expect(confirmation).toContainText('Câu hỏi đã duyệt giữ nguyên.');
  await confirmation.getByRole('button', { name: 'Hủy' }).click();
  await expect(control).toBeFocused();
  expect(requests).toEqual([]);
  await control.press('Space');
  await confirmation.getByRole('button', { name: 'Thu quyền duyệt' }).click();
  await expect(control).toHaveAttribute('aria-checked', 'false');
  await expect(control).toBeEnabled();
  await control.press('Space');
  await expect(control).toHaveAttribute('aria-checked', 'true');
  expect(requests).toEqual(['review=false', 'review=true']);
  await page.locator('.account-list-item').filter({ hasText: users[4].email }).click();
  await expect(page.getByRole('tab')).toHaveCount(2);
  await expect(general).toHaveAttribute('aria-selected', 'true');
  await general.press('ArrowLeft');
  await expect(page.getByRole('tab', { name: 'Bảo mật' })).toBeFocused();
});
