import { expect, it } from 'vitest';
import { chromium } from '@playwright/test';
import { readFileSync } from 'node:fs';

it('blind form withholds the key, restores progress and exports without the source material', async () => {
  const template = readFileSync('../../scripts/blind-review.html', 'utf8');
  const data = { run: 'synthetic', reviewer: 'GV1', items: [
    { code: 'item1', context: 'Nguồn minh họa', question: 'Câu hỏi', answer: 'B', options: ['Một','Hai','Ba','Bốn'], explanation: 'Minh họa' },
  ] };
  const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL ?? (process.platform === 'win32' ? 'chrome' : undefined) });
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(5000);
    await page.route('**/*', route => route.fulfill({ contentType: 'text/html', body: template.replace('__SESSION__', JSON.stringify(data)) }));
    await page.goto('http://blind.test/');
    expect(await page.locator('#solution').innerText()).toBe('');
    await page.selectOption('#answer', 'B');
    await page.selectOption('#difficulty', 'medium');
    await page.click('#reveal');
    expect(await page.locator('#solution').innerText()).toContain('· B');
    for (const box of await page.getByRole('checkbox').all()) await box.check();
    await page.selectOption('#decision', 'use');
    await page.click('#save');
    await page.reload();
    expect(await page.locator('#progress').innerText()).toContain('1/1');
    const download = page.waitForEvent('download');
    await page.click('#download');
    const json = readFileSync(await (await download).path(), 'utf8');
    expect(json).not.toContain('Nguồn minh họa');
    expect(JSON.parse(json).grades.item1.decision).toBe('use');
  } finally { await browser.close(); }
}, 20000);
