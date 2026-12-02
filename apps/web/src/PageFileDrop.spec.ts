import { describe, expect, it } from 'vitest';
import { selectPageFile } from './PageFileDrop';

const file = (name: string) => ({ name } as File);
describe('Lọc tệp thả toàn trang', () => {
  it('chỉ nhận đúng một tệp', () => {
    expect(() => selectPageFile([], '.csv')).toThrow('Vui lòng chỉ chọn một tệp.');
    expect(() => selectPageFile([file('a.csv'), file('b.csv')], '.csv')).toThrow('Vui lòng chỉ chọn một tệp.');
  });
  it('kiểm đuôi không phân biệt hoa thường, bỏ khoảng trắng trong accept', () => {
    const selected = file('CÂU HỎI.CSV');
    expect(selectPageFile([selected], '.xlsx, .csv')).toBe(selected);
    expect(selectPageFile([file('a.XLSM')], '.xlsx,.xlsm').name).toBe('a.XLSM');
  });
  it('không nhận đuôi giả hoặc không nằm trong accept', () => {
    for (const name of ['a.csv.exe', 'csv', 'a.xls', 'a']) {
      expect(() => selectPageFile([file(name)], '.csv,.xlsx')).toThrow('Định dạng không hỗ trợ, chỉ nhận .csv, .xlsx.');
    }
  });
  it('giữ thông báo riêng của màn AI, kiểm số lượng trước định dạng', () => {
    expect(() => selectPageFile([], '.pdf', 'Một tài liệu', 'Sai định dạng')).toThrow('Một tài liệu');
    expect(() => selectPageFile([file('a.png')], '.pdf', 'Một tài liệu', 'Sai định dạng')).toThrow('Sai định dạng');
  });
});
