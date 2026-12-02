import { afterAll, beforeAll, expect, it } from 'vitest';
import { chromium, type Browser, type Page } from '@playwright/test';
import { build } from 'vite';
import path from 'node:path';
import { chooseSubject } from '../../../tests/subject-combobox';

let browser: Browser;
let code = '';
beforeAll(async () => {
  const entry = 'virtual:subject-combobox-test.tsx';
  const source = path.resolve('src/SubjectCombobox.tsx').replace(/\\/g, '/');
  const result = await build({
    configFile: false, logLevel: 'silent', esbuild: { jsx: 'automatic', jsxDev: false },
    define: { 'process.env.NODE_ENV': JSON.stringify('production') },
    plugins: [{ name: 'subject-test', resolveId: id => id === entry ? entry : undefined,
      load: id => id === entry ? `import React from 'react'; import { createRoot } from 'react-dom/client'; import { SubjectCombobox } from ${JSON.stringify(source)};
        function App() { const [value, setValue] = React.useState(''); return <form onSubmit={e => { e.preventDefault(); window.submitted = true; }}><label><SubjectCombobox subjects={[{ id: 'd', name: 'Điện tử', code: 'DT01' }, { id: 'c', name: 'Cấu trúc dữ liệu', code: 'CTDL' }, { id: 'x', name: 'Điện tử', code: 'DT02' }]} value={value} onChange={setValue} {...window.props} /></label><button type="submit">Lưu</button><button type="button">Ngoài</button></form> } createRoot(document.getElementById('root')).render(<App />);` : undefined }],
    build: { write: false, minify: false, rollupOptions: { input: entry }, lib: { entry, name: 'subjectTest', formats: ['iife'] } },
  });
  const bundle = Array.isArray(result) ? result[0] : result;
  if (!('output' in bundle)) throw new Error('Thiếu bundle kiểm thử');
  code = bundle.output.find(chunk => chunk.type === 'chunk')?.code ?? '';
  browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL ?? (process.platform === 'win32' ? 'chrome' : undefined) });
}, 30000);
afterAll(async () => { await browser?.close(); });
async function mount(props: Record<string, unknown> = {}) {
  const page = await browser.newPage();
  page.on('pageerror', error => console.error(error.message));
  await page.route('http://subject.test/**', route => route.fulfill({ contentType: 'text/html', body: '<div id="root"></div>' }));
  await page.goto('http://subject.test/');
  await page.evaluate(props => { Object.assign(window, { props }); }, props);
  await page.addScriptTag({ content: code });
  await page.getByRole('button', { name: /Môn học/ }).waitFor({ timeout: 2000 });
  return page;
}
const trigger = (page: Page) => page.getByRole('button', { name: /Môn học/ });
const search = (page: Page) => page.getByRole('combobox', { name: 'Tìm môn học' });

it('lọc bỏ dấu, hoa thường, đ và mã môn; thông báo số kết quả, phân biệt tên trùng', async () => {
  const page = await mount({ allLabel: 'Tất cả' });
  try {
    await trigger(page).click();
    await search(page).fill('DIEN TU');
    expect(await page.getByRole('option').count()).toBe(2);
    expect(await page.getByRole('status').textContent()).toBe('2 môn học phù hợp.');
    expect(await page.getByRole('option', { name: 'Điện tử (DT02)', exact: true }).count()).toBe(1);
    await search(page).fill('ctdl');
    expect(await page.getByRole('option').count()).toBe(1);
    await search(page).fill('không có');
    expect(await page.getByRole('option').count()).toBe(0);
    expect(await page.getByRole('status').textContent()).toContain('Không tìm thấy');
  } finally { await page.close(); }
});
it('phím mũi tên, Enter, Escape, aria-selected và click ngoài', async () => {
  const page = await mount({ allLabel: 'Tất cả' });
  try {
    await trigger(page).press('ArrowDown');
    await search(page).press('ArrowDown');
    const activeId = await search(page).getAttribute('aria-activedescendant');
    expect(await page.locator(`[id="${activeId}"]`).textContent()).toContain('Điện tử');
    await search(page).press('ArrowUp');
    await search(page).press('ArrowDown');
    await search(page).press('Enter');
    expect(await trigger(page).textContent()).toBe('Điện tử (DT01)');
    expect(await trigger(page).evaluate(el => el === document.activeElement)).toBe(true);
    await trigger(page).click();
    expect(await page.getByRole('option', { selected: true }).getAttribute('data-subject-id')).toBe('d');
    await search(page).press('Escape');
    expect(await page.getByRole('listbox').count()).toBe(0);
    await trigger(page).click();
    await page.getByRole('button', { name: 'Ngoài' }).click();
    expect(await page.getByRole('listbox').count()).toBe(0);
  } finally { await page.close(); }
});
it('allowAll=false và không truyền allLabel đều không có dòng Tất cả', async () => {
  for (const props of [{ allLabel: 'Tất cả', allowAll: false }, { allowAll: true }, {}]) {
    const page = await mount(props);
    try { await trigger(page).click(); expect(await page.getByRole('option').count()).toBe(3); }
    finally { await page.close(); }
  }
});
it('hidden input gửi name/value; required chặn form rỗng và trả focus, disabled loại khỏi FormData', async () => {
  const page = await mount({ name: 'subjectId', required: true });
  try {
    expect(await page.locator('input[type=hidden][name=subjectId]').getAttribute('required')).not.toBeNull();
    await page.getByRole('button', { name: 'Lưu', exact: true }).click();
    expect(await page.evaluate(() => document.querySelector('form')!.checkValidity())).toBe(false);
    await search(page).press('Escape');
    await chooseSubject(trigger(page), { id: 'c' });
    expect(await page.evaluate(() => new FormData(document.querySelector('form')!).get('subjectId'))).toBe('c');
    expect(await page.evaluate(() => document.querySelector('form')!.checkValidity())).toBe(true);
    await page.getByRole('button', { name: 'Lưu', exact: true }).click();
    expect(await page.evaluate(() => Reflect.get(window, 'submitted'))).toBe(true);
  } finally { await page.close(); }
  const disabled = await mount({ name: 'subjectId', required: true, disabled: true });
  try {
    expect(await trigger(disabled).isDisabled()).toBe(true);
    expect(await disabled.evaluate(() => new FormData(document.querySelector('form')!).has('subjectId'))).toBe(false);
  } finally { await disabled.close(); }
});
