import { describe, expect, it } from 'vitest';
import ExcelJS from 'exceljs';
import { detectKind, readTable } from './read';

describe('account table formats', () => {
  it.each([
    ['csv', Buffer.from('MZgiả đuôi CSV')],
    ['tsv', Buffer.from('Tên\tEmail\nAn\u0000\tan@test.local')],
    ['txt', Buffer.from([1, 2, 3, 4, 32])],
    ['md', Buffer.from([0xff, 0xfe, 0x41])],
    ['json', Buffer.from('%PDF-1.7')],
    ['html', Buffer.from([0x50, 0x4b, 0x05, 0x06])],
  ])('từ chối nội dung nhị phân trong tệp .%s', async (extension, buffer) => {
    await expect(readTable(`users.${extension}`, buffer)).rejects.toThrow('Tệp không đúng định dạng hoặc bị hỏng. Hãy dùng tệp mẫu.');
  });
  it('báo dòng và số cột trong CSV lỗi dùng cho nhập tài khoản hoặc sinh viên', async () => {
    const csv = 'a,b,c,d,e,f,g,h\n1,2,3,4,5,6,7,8\n1,2,3,4,5,6,7,8\n1,2';
    await expect(readTable('tai-khoan.csv', Buffer.from(csv))).rejects.toThrow('Dòng 4 có 2 cột, cần 8 cột');
  });
  it('reads BOM JSON objects with ordered union of columns and scalar cells', async () => {
    const data = '\uFEFF' + JSON.stringify([{ 'Họ tên': 'Nguyễn An', Email: 'an@test.local' }, { Email: null, 'Mã SV': 123, Active: true }]);
    expect(await readTable('users.JSON', Buffer.from(data))).toEqual([
      ['Họ tên', 'Email', 'Mã SV', 'Active'], ['Nguyễn An', 'an@test.local', '', ''], ['', '', '123', 'true'],
    ]);
  });
  it('reads JSON array rows and filters empty rows', async () => {
    expect(await readTable('users.json', Buffer.from('[["Name","Email"],[" An ","an@test.local"],[],[null]]')))
      .toEqual([['Name', 'Email'], ['An', 'an@test.local']]);
  });
  it.each(['{', '{}', '[1]', '[[],{}]', '[{"name":{"nested":true}}]'])('rejects malformed/unsupported JSON %s', async value => {
    await expect(readTable('users.json', Buffer.from(value))).rejects.toThrow(/JSON/);
  });
  it.each(['html', 'htm'])('selects the first largest HTML table in %s and never executes scripts', async ext => {
    const html = '<script><table><tr><td>fake</td></tr></table></script><table><tr><td>small</td></tr></table><table><tr><th>Name</th><th>Email</th></tr><tr><td>An &amp; Bình</td><td>an@test.local</td></tr></table><table><tr><td>later</td></tr><tr><td>same size</td></tr></table>';
    expect(await readTable(`users.${ext}`, Buffer.from(html))).toEqual([['Name', 'Email'], ['An & Bình', 'an@test.local']]);
  });
  it('reports HTML without a table', async () => {
    await expect(readTable('users.html', Buffer.from('<p>No table</p>'))).rejects.toThrow('Không tìm thấy bảng');
  });
  it('reads XLSM through the safe Excel reader and checks ZIP signature', async () => {
    const workbook = new ExcelJS.Workbook();
    workbook.addWorksheet('Accounts').addRows([['Name', 'Email'], ['Nguyễn An', 'an@test.local']]);
    const bytes = Buffer.from(await workbook.xlsx.writeBuffer());
    expect(detectKind('users.xlsm', bytes)).toBe('xlsx');
    expect(await readTable('users.xlsm', bytes)).toEqual([['Name', 'Email'], ['Nguyễn An', 'an@test.local']]);
    expect(() => detectKind('fake.xlsm', Buffer.from('not a zip'))).toThrow('không đúng định dạng');
  });
  it.each(['doc', 'xls', 'ods', 'odt'])('gives conversion guidance for %s', ext => {
    expect(() => detectKind(`users.${ext}`, Buffer.from('data'))).toThrow('hãy lưu lại');
  });
});
