import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { detectHeader, extractStudentRows, initialPassword, matchHeader, MISSING_ROLE, normalizeStudentRows, parseRole } from './student-import';

describe('matchHeader', () => {
  it.each([
    ['Mã SV', 'studentCode'], ['MSSV', 'studentCode'], ['Họ và tên', 'displayName'], ['Họ tên', 'displayName'],
    ['E-mail', 'email'], ['Lớp hành chính', 'classCode'], ['STT', 'index'], ['Email (bắt buộc)', 'email'], ['Tên', 'firstName'], ['Họ đệm', 'lastName'],
  ])('%s → %s', (cell, field) => expect(matchHeader(cell)).toBe(field));
  it('ignores unrelated headers', () => expect(matchHeader('Ghi chú')).toBeUndefined());
});

describe('extractStudentRows', () => {
  it('finds the header below a title block and maps columns', () => {
    const rows = [['DANH SÁCH SINH VIÊN LỚP CNTT1'], ['Học kỳ 1'], ['STT', 'Mã SV', 'Họ và tên', 'Email', 'Lớp'], ['1', 'sv001', 'Nguyễn Văn Ánh', 'Anh@Example.edu.vn', 'cntt1'], ['STT', 'Mã SV', 'Họ và tên', 'Email', 'Lớp'], ['2', 'SV002', 'Trần Thị Bình', 'binh@example.edu.vn', 'CNTT1']];
    expect(detectHeader(rows)?.index).toBe(2);
    const result = extractStudentRows(rows);
    expect(result.headerFound).toBe(true);
    expect(result.rows).toEqual([
      { rowNumber: 4, studentCode: 'sv001', displayName: 'Nguyễn Văn Ánh', email: 'Anh@Example.edu.vn', classCode: 'cntt1', role: '' },
      { rowNumber: 6, studentCode: 'SV002', displayName: 'Trần Thị Bình', email: 'binh@example.edu.vn', classCode: 'CNTT1', role: '' },
    ]);
  });

  it('joins separate family-name and given-name columns', () => {
    const result = extractStudentRows([['MSSV', 'Họ đệm', 'Tên'], ['SV9', 'Lê Thị', 'Cúc']]);
    expect(result.rows[0].displayName).toBe('Lê Thị Cúc');
  });

  it('guesses fields when there is no header (plain PDF lines)', () => {
    const result = extractStudentRows([['1. SV010 Phạm Minh Đức duc@example.edu.vn']]);
    expect(result.headerFound).toBe(false);
    expect(result.rows[0]).toMatchObject({ studentCode: 'SV010', displayName: 'Phạm Minh Đức', email: 'duc@example.edu.vn' });
  });
});

describe('normalizeStudentRows', () => {
  it('normalizes case, builds email from code when a domain is given, and flags duplicates in the file', () => {
    const rows = normalizeStudentRows([
      { rowNumber: 2, studentCode: ' sv001 ', displayName: 'Nguyễn  Văn Ánh', email: '', classCode: 'cntt 1', role: 'SV' },
      { rowNumber: 3, studentCode: 'SV001', displayName: 'Khác', email: 'x@example.edu.vn', classCode: '', role: 'SV' },
      { rowNumber: 4, studentCode: '', displayName: 'A', email: 'bad', classCode: '', role: 'SV' },
    ], { emailDomain: '@Example.edu.vn' });
    expect(rows[0]).toMatchObject({ studentCode: 'SV001', displayName: 'Nguyễn Văn Ánh', email: 'sv001@example.edu.vn', classCode: 'CNTT1', issues: [] });
    expect(rows[1].issues.map((i) => i.message)).toEqual(['Trùng mã sinh viên với dòng 2']);
    expect(rows[2].issues.map((i) => i.field)).toEqual(['studentCode', 'displayName', 'email']);
  });
});

describe('initialPassword', () => {
  it('always has upper, lower and digit and 12 characters', () => {
    for (let i = 0; i < 50; i++) {
      const value = initialPassword(randomBytes);
      expect(value).toHaveLength(12);
      expect(value).toMatch(/[A-Z]/);
      expect(value).toMatch(/[a-z]/);
      expect(value).toMatch(/[2-9]/);
    }
  });
});

describe('vai trò khi nhập', () => {
  it.each(['Admin', 'Kỹ thuật viên', 'TECHNICIAN', 'OWNER'])('skips privileged input %s', (role) => {
    const [row] = normalizeStudentRows([{ rowNumber: 2, studentCode: '', displayName: 'Test User', email: 'test@example.local', classCode: '', role }]);
    expect(row.skip).toBe(true);
    expect(row.issues).toEqual([]);
  });
  it('reads the role column from an exported user list and skips admins', () => {
    const extracted = extractStudentRows([
      ['STT', 'Mã SV', 'Họ và tên', 'Email', 'Vai trò', 'Lớp HC', 'Trạng thái'],
      ['1', '', 'Quản trị Demo', 'admin@examai.local', 'Quản trị viên', '', 'Hoạt động'],
      ['2', '', 'Giảng viên Demo', 'lecturer@examai.local', 'Giảng viên', '', 'Hoạt động'],
      ['3', 'SV01', 'Sinh viên Một', 'sv01@examai.local', 'Sinh viên', 'CNTT1', 'Hoạt động'],
      ['4', 'SV04', 'Ai Đó', 'x@examai.local', 'Phụ huynh', '', ''],
    ]);
    const rows = normalizeStudentRows(extracted.rows);
    expect(rows.map((r) => [r.role, r.skip, r.issues.map((i) => i.field)])).toEqual([
      ['TECHNICIAN', true, []],
      ['LECTURER', false, []],
      ['STUDENT', false, []],
      [null, false, ['role']],
    ]);
  });

  it('lecturers need no student code; code and class are ignored for them', () => {
    const [row] = normalizeStudentRows([{ rowNumber: 2, studentCode: 'GV01', displayName: 'Cô Lan', email: 'lan@examai.local', classCode: 'CNTT1', role: 'Giảng viên' }]);
    expect(row).toMatchObject({ role: 'LECTURER', studentCode: '', classCode: '', issues: [] });
  });

  it('an empty role cell stays empty and is reported, keeping code and class for a later "Sinh viên" choice', () => {
    const [row] = normalizeStudentRows([{ rowNumber: 2, studentCode: 'sv9', displayName: 'Bạn Nam', email: 'nam@examai.local', classCode: 'cntt 1' }], { emailDomain: 'x.vn' });
    expect(row).toMatchObject({ role: null, studentCode: 'SV9', classCode: 'CNTT1', issues: [{ field: 'role', message: MISSING_ROLE }] });
  });

  it('builds an email from the code only once the row is a student', () => {
    const base = { rowNumber: 2, studentCode: 'SV9', displayName: 'Bạn Nam', email: '', classCode: '' };
    expect(normalizeStudentRows([base], { emailDomain: 'x.vn' })[0].email).toBe('');
    expect(normalizeStudentRows([{ ...base, role: 'STUDENT' }], { emailDomain: 'x.vn' })[0].email).toBe('sv9@x.vn');
  });

  it.each([['Sinh viên', 'STUDENT'], ['GV', 'LECTURER'], ['lecturer', 'LECTURER'], ['Admin', 'TECHNICIAN'], ['', ''], ['Khác', undefined]])('parseRole(%s) = %s', (value, expected) => {
    expect(parseRole(value)).toBe(expected);
  });
});
