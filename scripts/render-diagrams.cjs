// Xuất các sơ đồ Mermaid trong docs/ERD.md và docs/diagrams/*.mmd ra PNG bằng Chrome cài sẵn.
// Chạy: node scripts/render-diagrams.cjs
const path = require('path');
const fs = require('fs');
const repo = path.resolve(__dirname, '..');
const { chromium } = require(path.join(repo, 'node_modules/.pnpm/playwright@1.55.0/node_modules/playwright'));

const outDir = path.join(repo, 'docs/diagrams');
fs.mkdirSync(outDir, { recursive: true });

const names = ['erd-00-tong-quan', 'erd-01-nguoi-dung-hoc-vu', 'erd-02-ngan-hang-cau-hoi', 'erd-03-de-thi-thi-sinh', 'erd-04-luot-lam-bai', 'erd-05-ai-nhat-ky'];
const md = fs.readFileSync(path.join(repo, 'docs/ERD.md'), 'utf8').replace(/\r\n/g, '\n');
const jobs = [...md.matchAll(/## (.+)\n\n```mermaid\n([\s\S]*?)```/g)].map((m, i) => ({ file: names[i], title: 'ERD – ' + m[1], code: m[2] }));

const page = (title, code) => `<html><body style="margin:0;background:#fff">
<div id="w" style="display:inline-block;padding:24px;background:#fff">
<div style="font:600 22px 'Segoe UI',sans-serif;margin-bottom:12px;color:#18202b">${title}</div>
<pre class="mermaid">${code.replace(/</g, '&lt;')}</pre></div>
<script src="https://cdn.jsdelivr.net/npm/mermaid@11.4.1/dist/mermaid.min.js"></script>
<script>mermaid.initialize({startOnLoad:false,theme:'default',er:{useMaxWidth:false},flowchart:{useMaxWidth:false},fontFamily:'Segoe UI'});
mermaid.run().then(()=>window.done=1).catch(e=>window.done=String(e))</script></body></html>`;

(async () => {
  const browser = await chromium.launch({ channel: 'chrome' });
  const p = await browser.newPage({ deviceScaleFactor: 2, viewport: { width: 1600, height: 1000 } });
  for (const j of jobs) {
    await p.setContent(page(j.title, j.code));
    await p.waitForFunction(() => window.done, null, { timeout: 60000 });
    const d = await p.evaluate(() => window.done);
    if (d !== 1) throw new Error(j.file + ': ' + d);
    await p.locator('#w').screenshot({ path: path.join(outDir, j.file + '.png') });
    console.log('ok', j.file);
  }
  // Sơ đồ use case dạng SVG tự vẽ (docs/diagrams/*.svg)
  for (const f of fs.readdirSync(outDir).filter((f) => f.endsWith('.svg'))) {
    const svg = fs.readFileSync(path.join(outDir, f), 'utf8');
    await p.setContent(`<html><body style="margin:0;background:#fff"><div id="w" style="display:inline-block">${svg}</div></body></html>`);
    await p.locator('#w').screenshot({ path: path.join(outDir, f.replace(/\.svg$/, '.png')) });
    console.log('ok', f);
  }
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
