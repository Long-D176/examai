/**
 * Mật khẩu phổ biến (danh sách dò mật khẩu hay dùng, kèm biến thể tiếng Việt và mật khẩu demo của dự án).
 * So sánh không phân biệt hoa thường và bỏ ký tự đặc biệt ở cuối, nên "Password1!" cũng bị chặn.
 */
const COMMON = new Set([
  'password', 'password1', 'password12', 'password123', 'passw0rd', 'p@ssw0rd', 'p@ssword', 'pass1234', 'pa55word',
  '12345678', '123456789', '1234567890', '0123456789', '87654321', '12341234', '11223344', '12121212', '11111111', '00000000',
  'qwerty12', 'qwerty123', 'qwertyuiop', 'qwe12345', 'asdf1234', 'asdfghjk', 'zxcvbnm1', '1q2w3e4r', '1q2w3e4r5t', '1qaz2wsx', 'zaq12wsx', '123qweasd',
  'abc12345', 'abc123456', 'abcd1234', 'a1234567', 'aa123456', 'iloveyou', 'iloveyou1', 'welcome1', 'welcome123', 'letmein1', 'changeme', 'changeme1',
  'admin123', 'admin1234', 'administrator', 'login123', 'secret123', 'football', 'baseball', 'superman', 'sunshine', 'princess', 'dragon123', 'monkey123',
  'matkhau', 'matkhau1', 'matkhau12', 'matkhau123', 'matkhaumoi', 'sinhvien', 'sinhvien1', 'sinhvien123', 'giangvien', 'giangvien1', 'giangvien123',
  'vietnam1', 'vietnam123', 'hanoi123', 'saigon123', 'anhyeuem', 'emyeuanh', 'yeuemnhieu', 'demo123', 'examai', 'examai123', 'examai2026', 'test1234', 'test12345',
]);

/** Lý do mật khẩu mới quá yếu, hoặc null nếu chấp nhận được. Độ dài tối thiểu do DTO kiểm. */
export function weakPasswordReason(password: string, email?: string): string | null {
  const lower = password.toLowerCase();
  const core = lower.replace(/[^\p{L}\p{N}]+$/u, '');
  if (COMMON.has(lower) || COMMON.has(core)) return 'Mật khẩu này quá phổ biến, hãy chọn mật khẩu khác';
  if (/^(.)\1+$/u.test(password)) return 'Mật khẩu không được chỉ lặp lại một ký tự';
  if (/^\d+$/.test(password)) return 'Mật khẩu không được chỉ gồm chữ số';
  const local = email?.split('@')[0]?.toLowerCase() ?? '';
  if (local.length >= 4 && lower.includes(local)) return 'Mật khẩu không được chứa tên email';
  return null;
}
