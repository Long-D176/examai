import { afterEach, describe, expect, it, vi } from 'vitest';
import { downloadCsv, toCsv } from './csv';

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.useRealTimers(); });
describe('Xuất CSV trên trình duyệt', () => {
  it('quotes every cell, escapes quotes and preserves commas/newlines', () => {
    expect(toCsv(['Họ tên'], [['An, "Bình"\nx'], [null], [7.5]])).toBe('"Họ tên"\r\n"An, ""Bình""\nx"\r\n""\r\n"7.5"');
  });
  it('bảo vệ văn bản và giữ số âm ở các tệp tài khoản, báo cáo và giám sát', () => {
    expect(toCsv(['@Tên'], [['=1'], ['+1'], ['-1'], ['\tô'], ['\rô'], [-1]]))
      .toBe(['"\'@Tên"', '"\'=1"', '"\'+1"', '"\'-1"', '"\'\tô"', '"\'\rô"', '"-1"'].join('\r\n'));
  });
  it('downloads UTF-8 BOM and releases the object URL', async () => {
    vi.useFakeTimers();
    let blob: Blob | undefined;
    const revoke = vi.fn();
    const anchor = { href: '', download: '', click: vi.fn(), remove: vi.fn() };
    vi.stubGlobal('URL', { createObjectURL: (b: Blob) => { blob = b; return 'blob:test'; }, revokeObjectURL: revoke });
    vi.stubGlobal('document', { createElement: () => anchor, body: { appendChild: vi.fn() } });
    downloadCsv('kết-quả.csv', toCsv(['Tên'], [['An']]));
    expect(Array.from(new Uint8Array(await blob!.arrayBuffer())).slice(0, 3)).toEqual([239, 187, 191]);
    expect(blob!.type).toBe('text/csv;charset=utf-8');
    expect(anchor.download).toBe('kết-quả.csv');
    expect(anchor.click).toHaveBeenCalledOnce();
    expect(anchor.remove).toHaveBeenCalledOnce();
    vi.runAllTimers();
    expect(revoke).toHaveBeenCalledWith('blob:test');
  });
});
