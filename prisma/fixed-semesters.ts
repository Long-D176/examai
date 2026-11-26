/**
 * Danh mục học kỳ cố định: HK1, HK2, học kỳ hè cho các năm học 2026-2027 → 2036-2037 (33 học kỳ).
 * Lịch mỗi năm học Y-(Y+1): HK1 01/09/Y–15/01/(Y+1), HK2 16/01–31/05/(Y+1), hè 01/06–31/08/(Y+1).
 * Ngày lưu ở 00:00 UTC như form tạo học kỳ (`new Date('YYYY-MM-DD')`). Dùng chung cho seed và
 * `scripts/semesters-fixed.ts`.
 */
export const FIRST_ACADEMIC_YEAR = 2026;
export const LAST_ACADEMIC_YEAR = 2036;

export type FixedSemester = { code: string; name: string; academicYear: string; startsAt: Date; endsAt: Date };

const day = (value: string) => new Date(`${value}T00:00:00Z`);

export function fixedSemesters(first = FIRST_ACADEMIC_YEAR, last = LAST_ACADEMIC_YEAR): FixedSemester[] {
  const items: FixedSemester[] = [];
  for (let year = first; year <= last; year++) {
    const next = year + 1;
    const academicYear = `${year}-${next}`;
    items.push(
      { code: `HK1-${academicYear}`, name: `Học kỳ 1 - ${academicYear}`, academicYear, startsAt: day(`${year}-09-01`), endsAt: day(`${next}-01-15`) },
      { code: `HK2-${academicYear}`, name: `Học kỳ 2 - ${academicYear}`, academicYear, startsAt: day(`${next}-01-16`), endsAt: day(`${next}-05-31`) },
      { code: `HE-${academicYear}`, name: `Học kỳ hè - ${academicYear}`, academicYear, startsAt: day(`${next}-06-01`), endsAt: day(`${next}-08-31`) },
    );
  }
  return items;
}

/** Học kỳ cố định chứa thời điểm `at` (tính theo ngày UTC, gồm cả ngày kết thúc). */
export function fixedSemesterAt(at: Date, items = fixedSemesters()) {
  const time = Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate());
  return items.find((item) => item.startsAt.getTime() <= time && time <= item.endsAt.getTime());
}
