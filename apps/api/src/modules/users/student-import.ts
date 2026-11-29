/** Nhận diện cột và chuẩn hóa dòng cho việc nhập danh sách sinh viên/giảng viên từ CSV/Excel/Word/PDF. Không chạm DB. */

export type StudentField = 'studentCode' | 'displayName' | 'lastName' | 'firstName' | 'email' | 'role' | 'subjects' | 'index';
export type ImportRole = 'STUDENT' | 'LECTURER';

export type StudentRow = { rowNumber: number; studentCode: string; displayName: string; email: string; role?: string; subjects?: string };

export const fold = (value: string) => value.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

const ALIASES: [StudentField, string[]][] = [
  ['index', ['stt', 'tt', 'so tt', 'no', '#']],
  ['studentCode', ['ma sv', 'mssv', 'ma sinh vien', 'ma so sinh vien', 'ma hoc vien', 'ma so', 'student code', 'student id', 'studentcode', 'code', 'ma']],
  ['displayName', ['ho ten', 'ho va ten', 'ho va ten sinh vien', 'ten sinh vien', 'full name', 'fullname', 'name', 'display name', 'hoten']],
  ['subjects', ['mon', 'mon hoc', 'ten mon', 'ten mon hoc', 'ma mon', 'ma mon hoc', 'mon phu trach', 'mon giang day', 'mon day', 'subject', 'subjects', 'course', 'courses']],
  ['lastName', ['ho', 'ho dem', 'ho va ten dem', 'ho lot', 'last name']],
  ['firstName', ['ten', 'first name', 'given name']],
  ['email', ['email', 'e mail', 'thu dien tu', 'mail', 'email sinh vien']],
  ['role', ['vai tro', 'role', 'chuc vu', 'loai tai khoan', 'doi tuong']],
];

/** Giá trị ô Vai trò → vai trò. TECHNICIAN được nhận ra để bỏ qua (không nhập tài khoản quản trị qua tệp); undefined = không hiểu. */
export function parseRole(value: string): ImportRole | 'TECHNICIAN' | '' | undefined {
  const key = fold(value);
  if (!key) return '';
  if (['sinh vien', 'student', 'sv', 'hoc sinh', 'thi sinh', 'hoc vien'].includes(key)) return 'STUDENT';
  if (['giang vien', 'lecturer', 'teacher', 'gv', 'giao vien', 'can bo giang day'].includes(key)) return 'LECTURER';
  if (['ky thuat vien', 'technician', 'owner', 'quan tri vien', 'quan tri', 'admin', 'administrator', 'qtv'].includes(key)) return 'TECHNICIAN';
  return undefined;
}

export function matchHeader(cell: string): StudentField | undefined {
  const key = fold(cell);
  if (!key) return undefined;
  for (const [field, aliases] of ALIASES) if (aliases.includes(key)) return field;
  // "Email (bắt buộc)", "Mã SV*"...: so khớp tiền tố cho tên cột có chú thích kèm theo.
  for (const [field, aliases] of ALIASES) if (aliases.some((alias) => alias.length >= 3 && key.startsWith(`${alias} `))) return field;
  return undefined;
}

/** Dòng tiêu đề: trong 15 dòng đầu, dòng có ít nhất 2 cột nhận diện được (một trong đó là tên, mã hoặc email). */
export function detectHeader(rows: string[][]): { index: number; columns: Partial<Record<StudentField, number>> } | null {
  for (let i = 0; i < Math.min(15, rows.length); i++) {
    const columns: Partial<Record<StudentField, number>> = {};
    rows[i].forEach((cell, col) => { const field = matchHeader(cell); if (field && columns[field] === undefined) columns[field] = col; });
    const keyFields = ['studentCode', 'displayName', 'email', 'firstName'].filter((f) => columns[f as StudentField] !== undefined).length;
    if (Object.keys(columns).length >= 2 && keyFields >= 1) return { index: i, columns };
  }
  return null;
}

const EMAIL = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/;
const CODE = /^[A-Za-z0-9][A-Za-z0-9._-]{1,49}$/;

/** Không có tiêu đề (thường gặp ở PDF): đoán theo nội dung ô — email, mã có chữ số, phần còn lại là họ tên. */
function guessRow(cells: string[]) {
  const tokens = cells.length === 1 ? cells[0].split(/\s+/) : cells;
  let email = '';
  let studentCode = '';
  const rest: string[] = [];
  for (const raw of tokens) {
    const token = raw.trim();
    if (!token) continue;
    if (!email && EMAIL.test(token)) email = token;
    else if (!studentCode && /\d/.test(token) && CODE.test(token) && !/^\d{1,3}\.?$/.test(token)) studentCode = token;
    else if (/^\d{1,3}\.?$/.test(token) && !rest.length) continue; // số thứ tự đầu dòng
    else rest.push(token);
  }
  return { email, studentCode, displayName: rest.join(' ') };
}

export function extractStudentRows(rows: string[][]): { rows: StudentRow[]; columns: StudentField[]; headerFound: boolean } {
  const header = detectHeader(rows);
  if (!header) {
    return { headerFound: false, columns: [], rows: rows.map((cells, i) => ({ rowNumber: i + 1, ...guessRow(cells) })).filter((row) => row.email || row.studentCode) };
  }
  const { columns } = header;
  const get = (cells: string[], field: StudentField) => (columns[field] === undefined ? '' : (cells[columns[field]!] ?? '').trim());
  const out: StudentRow[] = [];
  rows.slice(header.index + 1).forEach((cells, i) => {
    // Bỏ dòng lặp lại tiêu đề (bảng PDF/Word nhiều trang) và dòng tổng cộng không có dữ liệu chính.
    if (detectHeader([cells])) return;
    const name = get(cells, 'displayName') || [get(cells, 'lastName'), get(cells, 'firstName')].filter(Boolean).join(' ');
    const row = { rowNumber: header.index + i + 2, studentCode: get(cells, 'studentCode'), displayName: name, email: get(cells, 'email'), role: get(cells, 'role'), ...(columns.subjects !== undefined ? { subjects: get(cells, 'subjects') } : {}) };
    if (row.studentCode || row.displayName || row.email) out.push(row);
  });
  return { rows: out, columns: Object.keys(columns) as StudentField[], headerFound: true };
}

export type RowIssue = { field?: keyof StudentRow; message: string };

/** Thông báo cho dòng chưa có vai trò; giao diện dựa vào `field: 'role'` + nội dung này để hiện ô chọn. */
export const MISSING_ROLE = 'Chưa có vai trò';

/**
 * Chuẩn hóa và kiểm tra cục bộ (không cần DB): vai trò (cột Vai trò; trống thì `role = null` và báo "Chưa có vai trò"
 * — không tự gán mặc định, Admin chọn từng dòng ở bước xem trước), định dạng, trùng trong chính tệp, sinh email từ mã
 * cho sinh viên nếu có tên miền. Dòng Quản trị viên có `skip` (không nhập, không tính lỗi).
 * Giảng viên không cần mã sinh viên; mã SV của dòng giảng viên bị bỏ qua. Cột không nhận diện được (vd. Lớp HC ở tệp cũ) bị bỏ qua.
 */
export function normalizeStudentRows(rows: StudentRow[], options: { emailDomain?: string } = {}) {
  const domain = options.emailDomain?.trim().replace(/^@/, '').toLowerCase();
  const seenEmail = new Map<string, number>();
  const seenCode = new Map<string, number>();
  return rows.map((input) => {
    const issues: RowIssue[] = [];
    const parsedRole = parseRole(input.role ?? '');
    const role: ImportRole | 'TECHNICIAN' | null = parsedRole === '' || parsedRole === undefined ? null : parsedRole;
    if (parsedRole === undefined) issues.push({ field: 'role', message: `Vai trò "${input.role}" không hợp lệ — chọn Sinh viên hoặc Giảng viên` });
    else if (parsedRole === '') issues.push({ field: 'role', message: MISSING_ROLE });
    const isStudent = role === 'STUDENT';
    const subjectTokens = role === 'LECTURER' ? splitSubjectCell(input.subjects ?? '') : [];
    // Chưa có vai trò: giữ mã SV để khi Admin chọn "Sinh viên" thì dùng được ngay.
    const studentCode = role === 'LECTURER' || role === 'TECHNICIAN' ? '' : input.studentCode.replace(/\s+/g, '').toUpperCase();
    const displayName = input.displayName.replace(/\s+/g, ' ').trim().normalize('NFC');
    let email = input.email.trim().toLowerCase();
    if (!email && isStudent && studentCode && domain) email = `${studentCode.toLowerCase()}@${domain}`;
    if (role === 'TECHNICIAN') return { rowNumber: input.rowNumber, studentCode, displayName, email, role, subjectTokens, skip: true, issues: [] as RowIssue[] };
    if (isStudent && !studentCode) issues.push({ field: 'studentCode', message: 'Thiếu mã sinh viên' });
    else if (isStudent && !CODE.test(studentCode)) issues.push({ field: 'studentCode', message: 'Mã sinh viên chỉ gồm chữ, số, dấu chấm, gạch (2–50 ký tự)' });
    if (displayName.length < 2) issues.push({ field: 'displayName', message: 'Thiếu họ tên' });
    else if (displayName.length > 120) issues.push({ field: 'displayName', message: 'Họ tên quá 120 ký tự' });
    if (!email) issues.push({ field: 'email', message: isStudent ? (domain ? 'Thiếu email và mã sinh viên để tạo email' : 'Thiếu email (hoặc nhập tên miền để tạo email từ mã sinh viên)') : 'Thiếu email' });
    // Trùng mã chỉ có nghĩa với sinh viên; dòng chưa chọn vai trò vẫn được ghi nhận để báo trùng khi chọn Sinh viên.
    else if (!EMAIL.test(email) || email.length > 254) issues.push({ field: 'email', message: 'Email không hợp lệ' });
    if (email && seenEmail.has(email)) issues.push({ field: 'email', message: `Trùng email với dòng ${seenEmail.get(email)}` });
    if (studentCode && seenCode.has(studentCode)) issues.push({ field: 'studentCode', message: `Trùng mã sinh viên với dòng ${seenCode.get(studentCode)}` });
    if (email && !seenEmail.has(email)) seenEmail.set(email, input.rowNumber);
    if (studentCode && !seenCode.has(studentCode)) seenCode.set(studentCode, input.rowNumber);
    return { rowNumber: input.rowNumber, studentCode, displayName, email, role, subjectTokens, skip: false, issues };
  });
}

/** Mật khẩu ban đầu ngẫu nhiên, dễ đọc (bỏ ký tự dễ nhầm), 12 ký tự gồm chữ hoa, thường và số. */
export function initialPassword(random: (n: number) => Buffer) {
  const groups = ['ABCDEFGHJKLMNPQRSTUVWXYZ', 'abcdefghijkmnpqrstuvwxyz', '23456789'];
  const all = groups.join('');
  const bytes = random(24);
  const chars = groups.map((g, i) => g[bytes[i] % g.length]);
  for (let i = 3; i < 12; i++) chars.push(all[bytes[i] % all.length]);
  // Trộn vị trí để ba ký tự bắt buộc không luôn ở đầu.
  for (let i = chars.length - 1; i > 0; i--) { const j = bytes[12 + (i % 12)] % (i + 1); [chars[i], chars[j]] = [chars[j], chars[i]]; }
  return chars.join('');
}

/** Giữ dấu phẩy để đối chiếu nguyên tên môn trước khi thử tách. */
export function splitSubjectCell(value: string): string[] {
  const seen = new Set<string>();
  return value.split(/[;|\r\n]+/).map(token => token.trim()).filter(token => {
    const key = fold(token);
    if (!key || seen.has(key)) return false;
    seen.add(key); return true;
  });
}
