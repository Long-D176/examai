import { afterEach, describe, expect, it, vi } from 'vitest';
import { deflateRawSync } from 'node:zlib';
import ExcelJS from 'exceljs';
import { checkOfficeZip, parseInWorker } from './parse-safety';
import { readTable } from './read';
/** ZIP nhỏ sinh tại chỗ; directory mô tả payload nén, không lưu fixture lớn. */
function zip(expanded: number, entries = 1) {
  const compressed = deflateRawSync(Buffer.alloc(expanded));
  const records: Buffer[] = [];
  for (let i = 0; i < entries; i++) {
    const record = Buffer.alloc(47);
    record.writeUInt32LE(0x02014b50); record.writeUInt16LE(8, 10);
    record.writeUInt32LE(compressed.length, 20); record.writeUInt32LE(expanded, 24);
    record.writeUInt16LE(1, 28); record[46] = 97;
    records.push(record);
  }
  const directory = Buffer.concat(records), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50); end.writeUInt16LE(entries, 8); end.writeUInt16LE(entries, 10);
  end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(compressed.length, 16);
  return Buffer.concat([compressed, directory, end]);
}
afterEach(() => vi.unstubAllEnvs());
describe('Giới hạn parser', () => {
  it('chặn tỷ lệ nén và số entry', () => {
    expect(() => checkOfficeZip(zip(100000))).toThrow('100:1');
    expect(() => checkOfficeZip(zip(1, 10001))).toThrow('10.000');
  });
  it('chặn tổng kích thước và ZIP bị cắt', () => {
    vi.stubEnv('MAX_UNCOMPRESSED_BYTES', '100');
    expect(() => checkOfficeZip(zip(200))).toThrow();
    expect(() => checkOfficeZip(Buffer.from('PK'))).toThrow();
  });
  it('terminate worker khi hết hạn và xử lý PDF hỏng', async () => {
    vi.stubEnv('PARSE_TIMEOUT_MS', '1');
    await expect(parseInWorker('pdf', Buffer.from('%PDF-invalid'))).rejects.toThrow('quá thời gian');
    vi.unstubAllEnvs();
    await expect(parseInWorker('pdf', Buffer.from('%PDF-invalid'))).rejects.toThrow();
  });
  it('giới hạn số parser đồng thời và trả lại slot sau timeout', async () => {
    vi.stubEnv('PARSE_TIMEOUT_MS', '100');
    const first = parseInWorker('pdf', Buffer.from('%PDF-invalid')).catch(() => undefined);
    const second = parseInWorker('pdf', Buffer.from('%PDF-invalid')).catch(() => undefined);
    await expect(parseInWorker('pdf', Buffer.from('%PDF-invalid'))).rejects.toMatchObject({ status: 429 });
    await Promise.all([first, second]);
    // Worker PDF có thể trả lỗi hỏng tệp trước 100ms khi máy đã nóng; ca này cần buộc timeout.
    vi.stubEnv('PARSE_TIMEOUT_MS', '1');
    await expect(parseInWorker('pdf', Buffer.from('%PDF-invalid'))).rejects.toThrow('quá thời gian');
  });
  it('đọc XLSX thật đúng nội dung', async () => {
    const workbook = new ExcelJS.Workbook();
    workbook.addWorksheet('Dữ liệu').addRows([['Tên'], ['An'], ['Bình']]);
    const buffer = Buffer.from(await workbook.xlsx.writeBuffer());
    expect(await readTable('test.xlsx', buffer)).toEqual([['Tên'], ['An'], ['Bình']]);
  });
  it('dừng XLSX khi quá giới hạn dòng', async () => {
    const workbook = new ExcelJS.Workbook();
    workbook.addWorksheet('Dữ liệu').addRows([['Tên'], ['An'], ['Bình']]);
    const buffer = Buffer.from(await workbook.xlsx.writeBuffer());
    vi.stubEnv('MAX_IMPORT_ROWS', '1');
    await expect(readTable('test.xlsx', buffer)).rejects.toThrow('MAX_IMPORT_ROWS');
  });
  it('không tin directory khai thiếu kích thước giải nén thực', async () => {
    const workbook = new ExcelJS.Workbook();
    workbook.addWorksheet('Dữ liệu').addRows([['Tên'], ['An']]);
    const buffer = Buffer.from(await workbook.xlsx.writeBuffer());
    const name = Buffer.from('xl/worksheets/sheet1.xml');
    for (let cursor = 0; cursor < buffer.length - 46; cursor++) {
      if (buffer.readUInt32LE(cursor) === 0x02014b50 && buffer.subarray(cursor + 46, cursor + 46 + name.length).equals(name)) {
        buffer.writeUInt32LE(1, cursor + 24);
        break;
      }
    }
    expect(() => checkOfficeZip(buffer)).not.toThrow();
    await expect(readTable('test.xlsx', buffer)).rejects.toThrow();
  });
});
