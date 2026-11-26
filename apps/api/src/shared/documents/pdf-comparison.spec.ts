import { describe, it, expect } from 'vitest';
import PDFDocument from 'pdfkit';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { extractPdfPages } from './read';

const legacy = createRequire(__filename)('pdf-parse/lib/pdf-parse.js');
async function fixture(blank = false) {
  const doc = new PDFDocument({ autoFirstPage: false, compress: false });
  const parts: Buffer[] = [];
  const done = new Promise<Buffer>((resolve) => { doc.on('data', b => parts.push(b)); doc.on('end', () => resolve(Buffer.concat(parts))); });
  doc.font(resolve(__dirname, '../../../assets/fonts/BeVietnamPro_400Regular.ttf'));
  for (let index = 0; index < (blank ? 1 : 3); index++) {
    doc.addPage();
    if (!blank) {
      doc.text(`Tiếng Việt: kỳ thi số ${index + 1}`, 50, 50);
      doc.text('Họ và tên', 50, 90, { lineBreak: false });
      doc.text('Điểm', 280, 90);
      doc.text('Nguyễn Ánh', 50, 120, { lineBreak: false });
      doc.text('8.5', 280, 120);
    }
  }
  doc.end();
  return done;
}

describe('So sánh PDF cũ và unpdf', () => {
  it('giữ số trang, tiếng Việt và cột bảng trên PDF nhiều trang', async () => {
    const buffer = await fixture();
    const before: { page: number; text: string }[] = [];
    const result = await legacy(buffer, { pagerender: async (page: { pageIndex: number; getTextContent: () => Promise<{ items: { str: string }[] }> }) => {
      const text = (await page.getTextContent()).items.map(i => i.str).join('').normalize('NFC');
      before.push({ page: page.pageIndex + 1, text });
      return text;
    } });
    const after = await extractPdfPages(buffer, { cells: true });
    expect(result.numpages).toBe(3);
    expect(after).toHaveLength(3);
    for (let i = 0; i < 3; i++) {
      expect(after[i].page).toBe(i + 1);
      expect(after[i].text.replace(/\s/g, '')).toBe(before[i].text.replace(/\s/g, ''));
      expect(after[i].text).toContain('Nguyễn Ánh');
      expect(after[i].text).toMatch(/Họ và tên\t+Điểm/);
    }
  }, 30_000);
  it('giữ trang rỗng chữ và từ chối PDF hỏng', async () => {
    const empty = await fixture(true);
    // PDF.js 1.x đọc cả ArrayBuffer khi Buffer ngắn dùng pool; truyền bản sao chỉ chứa PDF này.
    expect((await legacy(Uint8Array.from(empty))).numpages).toBe(1);
    expect(await extractPdfPages(empty)).toEqual([{ page: 1, text: '' }]);
    const broken = Buffer.from('%PDF-1.7\ninvalid');
    await expect(legacy(broken)).rejects.toBeDefined();
    await expect(extractPdfPages(broken)).rejects.toThrow();
  }, 30_000);
});
