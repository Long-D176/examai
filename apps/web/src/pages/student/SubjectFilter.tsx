type Filters = { semester: string; subject: string; status: string };
type Enrollment = { status: string; section: { subject: { id: string }; semester: { id: string } } };

/**
 * Chọn môn phải hiện ngay lớp của môn đó: nếu học kỳ / trạng thái đang chọn không có lớp nào của môn
 * thì đổi hai ô này theo đăng ký của môn, ưu tiên giữ học kỳ, rồi đến trạng thái.
 */
export function filtersForSubject(items: Enrollment[], current: Filters, subject: string): Filters {
  const next = { ...current, subject };
  if (!subject) return next;
  const own = items.filter((item) => item.section.subject.id === subject);
  const inSemester = own.filter((item) => !current.semester || item.section.semester.id === current.semester);
  if (inSemester.some((item) => item.status === current.status)) return next;
  const pool = inSemester.length ? inSemester : own;
  const match = pool.find((item) => item.status === current.status) ?? pool.find((item) => item.status === 'ENROLLED') ?? pool[0];
  if (!match) return next;
  return { semester: inSemester.length ? current.semester : '', subject, status: match.status };
}
