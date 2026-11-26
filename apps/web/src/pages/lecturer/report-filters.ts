import type { Exam } from '../../types';

export const reportDefaults = {
  subjectId: '', semesterId: '', type: '', creatorId: '', status: 'reported', search: '',
};
export type ReportFilterValues = typeof reportDefaults;
export type ReportSelectKey = Exclude<keyof ReportFilterValues, 'search'>;
export const reportTypeLabels: Record<string, string> = {
  CENTRALIZED: 'Tập trung', CLASS_BASED: 'Theo lớp học phần',
};
export const reportStatusLabels: Record<string, string> = {
  reported: 'Công bố & đã đóng', all: 'Tất cả trạng thái',
  DRAFT: 'Nháp', PUBLISHED: 'Đã công bố', CLOSED: 'Đã đóng',
};
export function matchesReport(exam: Exam, filters: ReportFilterValues, omit?: ReportSelectKey) {
  return Object.entries(filters).every(([key, value]) => {
    if (key === omit || !value) return true;
    if (key === 'search') return exam.title.toLocaleLowerCase('vi').includes(value.trim().toLocaleLowerCase('vi'));
    if (key === 'status') {
      if (value === 'all') return true;
      if (value === 'reported') return exam.status === 'PUBLISHED' || exam.status === 'CLOSED';
    }
    return exam[key as ReportSelectKey] === value;
  });
}
export function reportOptions(exams: Exam[], filters: ReportFilterValues, key: ReportSelectKey) {
  const labels = new Map<string, string>();
  for (const exam of exams) {
    const value = exam[key];
    if (!value) continue;
    const label = key === 'subjectId' ? exam.subject?.name
      : key === 'semesterId' ? exam.semester?.name
      : key === 'creatorId' ? exam.creator?.displayName
      : key === 'type' ? reportTypeLabels[value] : reportStatusLabels[value];
    labels.set(value, label ?? value);
  }
  if (key === 'status') for (const [value, label] of Object.entries(reportStatusLabels)) labels.set(value, label);
  const selected = filters[key];
  if (selected && !labels.has(selected)) labels.set(selected, 'Giá trị đã chọn');
  const others = exams.filter((exam) => matchesReport(exam, filters, key));
  return [...labels].map(([value, label]) => ({
    value, label,
    count: others.filter((exam) => matchesReport(exam, { ...reportDefaults, status: 'all', [key]: value })).length,
  })).filter((option) => option.count > 0 || option.value === selected || ['reported', 'all'].includes(option.value));
}
