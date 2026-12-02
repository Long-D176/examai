import { describe, expect, it } from 'vitest';
import { csvCell, spreadsheetCell, renderExam, renderTable } from './write';
import ExcelJS from 'exceljs';
import mammoth from 'mammoth';
import { extractPdfPages } from './read';
describe('Chặn công thức khi xuất bảng', () => {
  it.each(['=1', '+1', '-1', '@a', '\tx', '\rx'])('vô hiệu hóa ô chữ %j', (value) => {
    expect(spreadsheetCell(value)).toBe("'" + value);
    expect(csvCell(value)).toBe('"' + "'" + value + '"');
  });
  it('giữ kiểu số và chuỗi bình thường', () => {
    expect(spreadsheetCell(-1)).toBe(-1);
    expect(csvCell(-1)).toBe('"-1"');
    expect(spreadsheetCell('An')).toBe('An');
  });
  it('XLSX giữ số và bảo vệ tiêu đề, metadata và dữ liệu', async () => {
    const result = await renderTable('xlsx', { title: '=title', subtitle: '@subtitle', headers: ['+header', 'Số'], rows: [['-text', -2]] });
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(result.buffer as unknown as ArrayBuffer);
    const sheet = workbook.worksheets[0];
    expect(sheet.getCell('A1').value).toBe("'=title");
    expect(sheet.getCell('A2').value).toBe("'@subtitle");
    expect(sheet.getCell('A4').value).toBe("'+header");
    expect(sheet.getCell('A5').value).toBe("'-text");
    expect(sheet.getCell('B5').value).toBe(-2);
  });
  it('Word, PDF và Excel xuất cả tập đề và ghi số câu phát ngẫu nhiên', async () => {
    const questions = ['Câu thử nghiệm thứ nhất?', 'Câu thử nghiệm thứ hai?'].map((content) => ({
      content, difficulty: 'EASY', weight: 1, options: [{ content: '-2', isCorrect: false }, { content: '2', isCorrect: true }],
    }));
    const document = { title: 'Tập đề mẫu', questions, questionsPerAttempt: 1, includeAnswers: false, durationMinutes: 60 };
    const docx = await renderExam('docx', document);
    const text = (await mammoth.extractRawText({ buffer: docx.buffer })).value;
    expect(text).toContain('Mỗi thí sinh nhận 1 câu ngẫu nhiên');
    expect(text).toContain(questions[1].content);
    const pdf = await renderExam('pdf', document);
    const pdfText = (await extractPdfPages(pdf.buffer)).map((page) => page.text).join(' ').replace(/\s+/gu, ' ');
    expect(pdfText).toContain('Mỗi thí sinh nhận 1 câu ngẫu nhiên');
    const xlsx = await renderExam('xlsx', document);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(xlsx.buffer as unknown as ArrayBuffer);
    expect(workbook.getWorksheet('Thông tin')?.getCell('B9').value).toBe('Mỗi thí sinh nhận 1 câu ngẫu nhiên');
    expect(workbook.getWorksheet('Câu hỏi')?.getCell('B3').value).toBe(questions[1].content);
    expect(workbook.getWorksheet('Câu hỏi')?.getCell('C2').value).toBe("'-2");
  });
});
