import { describe, expect, it } from 'vitest';
import { csvCell, spreadsheetCell, renderTable } from './write';
import ExcelJS from 'exceljs';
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
});
