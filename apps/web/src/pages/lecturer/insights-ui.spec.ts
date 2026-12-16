import { it, expect } from 'vitest';
import { chromium } from '@playwright/test';
import { build } from 'vite';
import path from 'node:path';
import { readFileSync } from 'node:fs';

it('shows history and the comparison, requires an explicit decision before opening a new draft', async () => {
  const entry = 'virtual:review';
  const source = path.resolve('src/pages/lecturer/Insights.tsx').replace(/\\/g, '/');
  const result = await build({
    configFile: false, logLevel: 'silent', esbuild: { jsx: 'automatic', jsxDev: false }, define: { 'process.env.NODE_ENV': JSON.stringify('production') },
    plugins: [{ name: 'insights-ui', resolveId: id => id === entry ? entry : undefined,
      load: id => id === entry ? `import React from 'react'; import {createRoot} from 'react-dom/client'; import {MemoryRouter} from 'react-router-dom';
      import {ExamInsight,BankInsights,CandidateHistory} from ${JSON.stringify(source)};
      const row={questionId:'snap',content:'Đề gốc',correctCount:60,answeredCount:80,encounteredCount:100,performance:{rate:.6,answeredRate:.75,skipRate:.2,observed:'MEDIUM'}};
      function App(){const [open,setOpen]=React.useState(false); return React.createElement(MemoryRouter,null,
        React.createElement(BankInsights,{id:'bank'}),React.createElement(CandidateHistory,{id:'c'}),
        React.createElement('button',{onClick:()=>setOpen(true)},'Mở báo cáo'),
        open && React.createElement(ExamInsight,{examId:'exam',row,counts:{a:60},close:()=>setOpen(false)}));}
      createRoot(document.getElementById('root')).render(React.createElement(App));` : undefined }],
    build: { write: false, minify: false, rollupOptions: { input: entry }, lib: { entry, name: 'review', formats: ['iife'] } },
  });
  const bundle = Array.isArray(result) ? result[0] : result;
  if (!('output' in bundle)) throw Error('Missing bundle');
  const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL ?? (process.platform === 'win32' ? 'chrome' : undefined) });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    page.setDefaultTimeout(4500);
    const prediction = { difficulty: 'HARD', reason: 'Phân tích nhiều bước' };
    const payload = { question: 'Đề mới', options: ['Một','Hai','Ba','Bốn'], answer: 0, explanation: 'Lời giải' };
    let suggested = false, draftId = '';
    await page.route('**/*', route => {
      const url = new URL(route.request().url()).pathname;
      if (!url.startsWith('/api/')) return route.fulfill({ contentType: 'text/html', body: '<div id="root"></div>' });
      if (url.endsWith('/history')) return route.fulfill({ json: [{ revision: 1, createdAt: new Date().toISOString(), action: 'EDIT', reason: 'Sửa đơn vị', before: { payload } }] });
      if (url.endsWith('/insights')) return route.fulfill({ json: { version: 2, prediction: { status: 'SUCCEEDED', result: prediction }, history: [] } });
      if (route.request().method() === 'POST') {
        if (url.endsWith('/draft')) draftId = 'draft-id';
        else suggested = true;
      }
      return route.fulfill({ json: { version: 1, difficulty: 'EASY', prediction, hasSource: true,
        options: [{ id: 'a', content: 'Một', correct: true }],
        suggestion: suggested ? { id: 'task', status: 'SUCCEEDED', draftId, result: { ...payload, reason: 'Sửa ý', quote: 'Tài liệu gốc' } } : null } });
    });
    await page.goto('http://review.test/');
    const css = [...readFileSync('src/main.tsx','utf8').matchAll(/^import '\.\/(.+\.css)';/gm)].map(m => 'src/' + m[1]);
    for (const file of [...css,'src/pages/lecturer/insights.css']) await page.addStyleTag({content:readFileSync(file,'utf8').replace(/@import[^;]+;/g,'')});
    await page.addScriptTag({ content: bundle.output.find(chunk => chunk.type === 'chunk')?.code ?? '' });
    await page.getByText('Độ khó dự đoán và lịch sử phiên bản').click();
    await page.getByText(/Phân tích nhiều bước/).waitFor();
    await page.getByText('Lịch sử xử lý câu AI').click();
    await page.getByText(/Trước khi sửa/).click();
    await page.getByText(/Sửa đơn vị/).waitFor();
    await page.getByText('Mở báo cáo').click();
    const dialog = page.getByRole('dialog');
    await dialog.getByText(/Dự đoán khác/).waitFor();
    expect(await dialog.innerText()).toContain('75%');
    await dialog.getByText('Đề xuất sửa bằng AI').click();
    await dialog.getByText('Tài liệu gốc').waitFor();
    expect(draftId).toBe('');
    await dialog.getByText('Tạo bản nháp mới').click();
    await dialog.getByText('Mở bản nháp mới').waitFor();
    expect(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
  } finally { await browser.close(); }
}, 30000);
