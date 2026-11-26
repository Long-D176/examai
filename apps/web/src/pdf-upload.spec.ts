import { describe, expect, it } from 'vitest';
import { isPdfFile, PDF_FILE_ERROR, selectDroppedFile, SINGLE_FILE_ERROR } from './pdf-upload';

const pdf = new File(['%PDF-1.4'], 'tài liệu.pdf', { type: 'application/pdf' });
const transfer = (...files: File[]): Pick<DataTransfer, 'files'> => ({
  files: Object.assign(files, { item: (index: number) => files[index] ?? null }),
});

describe('isPdfFile (học liệu AI)', () => {
  it.each(['tài liệu.pdf', 'SOURCE.PDF', 'giao-trinh.docx', 'bang.xlsx', 'du-lieu.csv', 'ghi-chu.txt', 'README.md'])('accepts %s', (name) => {
    expect(isPdfFile({ name, type: '' })).toBe(true);
  });

  it.each(['source.pdf.exe', 'source', 'anh.png', 'cu.doc', 'cu.xls'])('rejects %s', (name) => {
    expect(isPdfFile({ name, type: 'application/pdf' })).toBe(false);
  });
});

describe('selectDroppedFile', () => {
  it('returns the original single file for the shared upload handler', () => {
    expect(selectDroppedFile(transfer(pdf))).toBe(pdf);
  });

  it('rejects empty drops (including text or links)', () => {
    expect(() => selectDroppedFile(transfer())).toThrow(SINGLE_FILE_ERROR);
  });

  it('rejects multiple files without silently selecting the first', () => {
    expect(() => selectDroppedFile(transfer(pdf, pdf))).toThrow(SINGLE_FILE_ERROR);
    expect(() => selectDroppedFile(transfer(pdf, new File(['x'], 'x.txt')))).toThrow(SINGLE_FILE_ERROR);
  });

  it('rejects a single unsupported file with the upload validation message', () => {
    expect(() => selectDroppedFile(transfer(new File(['x'], 'anh.png', { type: 'image/png' })))).toThrow(PDF_FILE_ERROR);
  });
});
