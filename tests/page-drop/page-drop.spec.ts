import { expect, test, type Page } from '@playwright/test';

type Screen = 'questions' | 'ai' | 'accounts' | 'owner';
const subject = { id: 's1', code: 'MH01', name: 'Môn kiểm thử' };
const questionPreview = {
  id: 'preview1', expiresAt: '2099-01-01T00:00:00Z', rows: [], hints: [],
  pagination: { page: 1, pageCount: 1, total: 0 },
  summary: { total: 0, valid: 0, errors: 0, duplicates: 0, unknown: 0, suggested: 0, importable: 0, excluded: 0 },
};
const accountPreview = {
  fileName: 'ban-dau.CSV', headerFound: true, columns: [], section: null, hasSubjectColumn: false,
  summary: { total: 1, create: 1, existing: 0, skipped: 0, errors: 0, missingRole: 0, students: 1, lecturers: 0,
    subjectAssignments: 0, lecturersWithoutSubjects: 0, unknownSubjects: [], ambiguousSubjects: 0 },
  rows: [{ rowNumber: 2, studentCode: 'SV01', displayName: 'Sinh viên kiểm thử', email: 'sv01@example.test', role: 'STUDENT', action: 'CREATE', issues: [], subjects: [], currentSubjects: [], subjectIssues: [] }], conflicts: [],
};

async function setup(page: Page, screen: Screen) {
  const calls: string[] = [];
  let release: (() => void) | undefined;
  let hold = false;
  await page.route('**/api/v1/**', async route => {
    const url = new URL(route.request().url());
    let body: unknown = { items: [], pagination: { page: 1, total: 0, pageCount: 1, totalPages: 1 }, summary: { total: 0, byStatus: {} }, unreadCount: 0 };
    if (url.pathname.endsWith('/auth/me')) body = { user: { id: 'test-user', email: 'test@example.test', displayName: 'Người kiểm thử', role: screen === 'owner' ? 'OWNER' : screen === 'accounts' ? 'TECHNICIAN' : 'LECTURER', mustChangePassword: false } };
    if (url.pathname.endsWith('/subjects')) body = { items: [subject] };
    // Ngân hàng câu hỏi lấy danh sách môn trong phạm vi từ chính phản hồi /questions.
    if (url.pathname.endsWith('/questions') && route.request().method() === 'GET') body = { ...(body as object), subjects: [subject] };
    if (url.pathname.endsWith('/lookups')) body = { subjects: [subject], courseSections: [] };
    if (url.pathname.endsWith('/ai/config')) body = { provider: 'mock', model: 'mock', requiresDocument: true };
    if (url.pathname.endsWith('/knowledge/documents') && route.request().method() === 'POST') {
      calls.push('upload');
      if (hold) await new Promise<void>(resolve => { release = resolve; });
      body = { id: 'doc1', status: 'READY' };
    }
    if (url.pathname.endsWith('/preview')) {
      calls.push('preview');
      if (hold) await new Promise<void>(resolve => { release = resolve; });
      body = screen === 'questions' ? questionPreview : accountPreview;
    }
    if (url.pathname.endsWith('/commit')) body = { created: 1, existing: 0, enrolled: 0, assignedSubjects: 0, lecturersWithSubjects: 0, credentials: [], skipped: [] };
    await route.fulfill({ json: body });
  });
  await page.goto(screen === 'owner' ? 'http://127.0.0.1:5193' : screen === 'ai' ? '/lecturer/ai-questions' : screen === 'questions' ? '/lecturer/questions' : '/admin/users');
  if (screen !== 'ai') await page.getByRole('button', { name: screen === 'questions' ? 'Tải tệp câu hỏi' : 'Nhập danh sách', exact: true }).click();
  const zone = page.locator(screen === 'ai' ? 'label.pdf-upload' : screen === 'questions' ? '.qi-drop' : '.dropzone');
  await expect(zone).toBeVisible();
  return { zone, calls, hold: () => { hold = true; }, release: () => { hold = false; release?.(); } };
}

async function drag(page: Page, names: string[], event = 'drop', selector = 'body') {
  const transfer = await page.evaluateHandle(names => {
    const data = new DataTransfer();
    for (const name of names) data.items.add(new File(['Dữ liệu kiểm thử'], name, { type: 'text/csv' }));
    return data;
  }, names);
  await page.locator(selector).dispatchEvent(event, { dataTransfer: transfer });
  await transfer.dispose();
}

for (const screen of ['questions', 'ai', 'accounts', 'owner'] as const) {
  test(`${screen}: thả ngoài khung, lớp phủ và kiểm tệp`, async ({ page }) => {
    const { zone, calls } = await setup(page, screen);
    const overlay = page.getByTestId('page-file-drop');
    // Không chặn kéo chữ hay thao tác nội bộ.
    expect(await page.evaluate(() => {
      const data = new DataTransfer(); data.setData('text/plain', 'chữ');
      const event = new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: data });
      document.body.dispatchEvent(event); return event.defaultPrevented;
    })).toBe(false);
    await expect(overlay).toHaveCount(0);
    await drag(page, ['ban-dau.CSV'], 'dragenter');
    await expect(overlay).toBeVisible();
    await expect(page.locator('.page-file-drop-announcement')).toContainText('Sẵn sàng nhận');
    await expect(overlay).toHaveCSS('pointer-events', 'none');
    for (const theme of ['light', 'dark']) {
      await page.evaluate(theme => document.documentElement.dataset.theme = theme, theme);
      await drag(page, ['ban-dau.CSV'], 'dragover');
      const contrast = await overlay.evaluate(element => {
        const card = element.querySelector('.page-file-drop-card')!;
        const luminance = (color: string) => {
          const values = color.match(/[\d.]+/g)!.slice(0, 3).map(Number).map(value => {
            const channel = value / 255;
            return channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4;
          });
          return values[0] * .2126 + values[1] * .7152 + values[2] * .0722;
        };
        const background = luminance(getComputedStyle(card).backgroundColor);
        return ['strong', 'span', 'small'].map(selector => {
          const foreground = luminance(getComputedStyle(card.querySelector(selector)!).color);
          return (Math.max(foreground, background) + .05) / (Math.min(foreground, background) + .05);
        });
      });
      for (const ratio of contrast) expect(ratio).toBeGreaterThanOrEqual(4.5);
      await page.screenshot({ path: `test-results/page-drop/${screen}-${theme}.png` });
    }
    await page.setViewportSize({ width: 375, height: 812 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await drag(page, ['ban-dau.CSV'], 'dragover');
    await expect(overlay).toHaveCSS('animation-name', 'none');
    await page.screenshot({ path: `test-results/page-drop/${screen}-375-dark.png` });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.keyboard.press('Escape');
    await expect(overlay).toHaveCount(0);
    await expect(zone).toBeVisible();
    await drag(page, ['ban-dau.CSV'], 'dragend');
    await drag(page, ['ban-dau.CSV'], 'dragenter');
    await drag(page, ['ban-dau.CSV'], 'dragleave');
    await expect(overlay).toHaveCount(0);
    await drag(page, ['ban-dau.CSV'], 'dragenter');
    await drag(page, ['ban-dau.CSV']);
    await expect(overlay).toHaveCount(0);
    await expect(zone).toContainText('ban-dau.CSV');
    await page.screenshot({ path: `test-results/page-drop/${screen}-selected-375.png` });
    const before = calls.length;
    await drag(page, ['sai.exe']);
    await expect(page.getByText(screen === 'ai' ? 'Định dạng không hỗ trợ, chỉ nhận PDF, Word (.docx), Excel (.xlsx), CSV, TXT hoặc Markdown.' : /Định dạng (chưa được|không) hỗ trợ/)).toBeVisible();
    await expect(zone).toContainText('ban-dau.CSV');
    await drag(page, ['a.csv', 'b.csv']);
    await expect(page.getByText(screen === 'ai' ? 'Vui lòng chỉ chọn một tệp tài liệu.' : 'Vui lòng chỉ chọn một tệp.')).toBeVisible();
    await expect(zone).toContainText('ban-dau.CSV');
    expect(calls).toHaveLength(before);
  });

  test(`${screen}: đang bận và rà soát không thay tệp, không rời trang`, async ({ page }) => {
    const state = await setup(page, screen);
    state.hold();
    await drag(page, ['ban-dau.CSV']);
    if (screen !== 'ai') await page.getByRole('button', { name: screen === 'questions' ? 'Xem trước khi nhập' : 'Xem trước', exact: true }).click();
    await expect.poll(() => state.calls.length).toBe(1);
    const url = page.url();
    await drag(page, ['thay-the.csv'], 'dragenter');
    await expect(page.getByTestId('page-file-drop')).toHaveCount(0);
    // defaultPrevented là bằng chứng trình duyệt không mở tệp, ngoài việc URL giữ nguyên.
    const blocked = await page.evaluate(() => {
      const data = new DataTransfer(); data.items.add(new File(['x'], 'thay-the.csv'));
      const event = new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: data });
      document.body.dispatchEvent(event); return event.defaultPrevented;
    });
    expect(blocked).toBe(true);
    state.release();
    if (screen === 'ai') {
      await expect(state.zone).toContainText('ban-dau.CSV');
      await page.evaluate(() => { document.body.style.minHeight = '2600px'; window.scrollTo(0, 2200); });
      await expect(state.zone).not.toBeInViewport();
      await drag(page, ['ngoai-khung.csv']);
      await expect(page.locator('.file-drop-feedback')).toContainText('Đã nhận ngoai-khung.csv');
      await expect(page.locator('.file-drop-feedback')).toBeInViewport();
    } else {
      if (screen === 'questions') await expect(page.getByRole('region', { name: 'Các dòng trong tệp' })).toBeVisible();
      else await expect(page.getByRole('button', { name: 'Chọn tệp khác', exact: true })).toBeVisible();
      await drag(page, ['thay-the.csv'], 'dragenter');
      await expect(page.getByTestId('page-file-drop')).toHaveCount(0);
      await drag(page, ['thay-the.csv']);
      expect(state.calls).toHaveLength(1);
      if (screen !== 'questions') {
        await expect(page.locator('.import-dialog')).toContainText('ban-dau.CSV');
        await page.getByRole('button', { name: 'Nhập 1 sinh viên', exact: true }).click();
        await expect(page.getByText('Đã tạo 1 tài khoản')).toBeVisible();
        await drag(page, ['thay-the.csv'], 'dragenter');
        await expect(page.getByTestId('page-file-drop')).toHaveCount(0);
        await drag(page, ['thay-the.csv']);
        expect(state.calls).toHaveLength(1);
      }
    }
    expect(page.url()).toBe(url);
  });
}

test('Màn mount sau cùng giữ quyền nhận tệp và dọn listener khi unmount', async ({ page }) => {
  const state = await setup(page, 'ai');
  await page.evaluate(async () => {
    const reactPath = '/node_modules/.vite/deps/react.js';
    const domPath = '/node_modules/.vite/deps/react-dom_client.js';
    // Dùng đúng URL Vite đã tải, kể cả hậu tố HMR, để dùng cùng registry instance.
    const componentPath = performance.getEntriesByType('resource').map(entry => entry.name).find(name => new URL(name).pathname === '/src/PageFileDrop.tsx');
    if (!componentPath) throw new Error('Không tìm thấy module nhận tệp đang chạy');
    const [react, dom, { PageFileDrop }] = await Promise.all([import(reactPath), import(domPath), import(componentPath)]);
    const { createElement } = react.default ?? react;
    const { createRoot } = dom.default ?? dom;
    const container = document.createElement('div');
    const output = document.createElement('output'); output.id = 'top-file';
    document.body.append(container, output);
    const root = createRoot(container);
    const render = (enabled: boolean) => root.render(createElement(PageFileDrop, {
      enabled, destination: 'màn trên cùng', accept: '.csv',
      onFile: (file: File) => { output.textContent = file.name; },
      onError: (message: string) => { output.textContent = message; },
    }));
    Object.assign(window, { enableTopFileDrop: () => render(true), removeTopFileDrop: () => root.unmount() });
    render(false);
  });
  await expect(page.locator('.page-file-drop-announcement')).toHaveCount(2);
  await drag(page, ['khoa.csv'], 'dragenter');
  await expect(page.getByTestId('page-file-drop')).toHaveCount(0);
  await drag(page, ['khoa.csv']);
  expect(state.calls).toHaveLength(0);
  await page.evaluate(() => (window as Window & { enableTopFileDrop: () => void }).enableTopFileDrop());
  await drag(page, ['tren.csv'], 'dragenter');
  await expect(page.getByTestId('page-file-drop')).toContainText('màn trên cùng');
  // Đi qua con không làm lớp phủ nhấp nháy.
  await drag(page, ['tren.csv'], 'dragenter', 'label.pdf-upload span');
  await drag(page, ['tren.csv'], 'dragleave', 'label.pdf-upload span');
  await expect(page.getByTestId('page-file-drop')).toBeVisible();
  await drag(page, ['tren.csv']);
  await expect(page.locator('#top-file')).toHaveText('tren.csv');
  expect(state.calls).toHaveLength(0);
  await page.evaluate(() => (window as Window & { removeTopFileDrop: () => void }).removeTopFileDrop());
  await drag(page, ['duoi.csv'], 'dragenter');
  await expect(page.getByTestId('page-file-drop')).toContainText('tài liệu nguồn');
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await expect(page.getByTestId('page-file-drop')).toHaveCount(0);
  await drag(page, ['duoi.csv'], 'dragenter');
  await drag(page, ['duoi.csv'], 'dragend');
  await expect(page.getByTestId('page-file-drop')).toHaveCount(0);
  await drag(page, ['duoi.csv'], 'dragenter');
  await expect(page.getByTestId('page-file-drop')).toBeVisible();
  await expect(page.getByTestId('page-file-drop')).toHaveCount(0, { timeout: 3000 });
  await drag(page, ['duoi.csv']);
  await expect(state.zone).toContainText('duoi.csv');
  expect(state.calls).toHaveLength(1);
});
