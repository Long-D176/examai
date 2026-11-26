import { describe, expect, it } from 'vitest';
import type { Exam } from '../../types';
import { matchesReport, reportDefaults, reportOptions } from './report-filters';
const exams = [
  { id: 'a', title: 'Toán A', subjectId: 'math', semesterId: 'one', status: 'PUBLISHED' },
  { id: 'b', title: 'Toán B', subjectId: 'math', semesterId: 'two', status: 'CLOSED' },
  { id: 'c', title: 'Nháp', subjectId: 'other', semesterId: 'one', status: 'DRAFT' },
] as Exam[];
describe('report facets', () => {
  it('excludes drafts by default and includes them explicitly', () => {
    expect(exams.filter((exam) => matchesReport(exam, reportDefaults))).toHaveLength(2);
    expect(exams.filter((exam) => matchesReport(exam, { ...reportDefaults, status: 'all' }))).toHaveLength(3);
  });
  it('counts against other filters and keeps a selected zero-count value', () => {
    const options = reportOptions(exams, { ...reportDefaults, subjectId: 'other', semesterId: 'two' }, 'subjectId');
    expect(options).toEqual([
      { value: 'math', label: 'math', count: 1 },
      { value: 'other', label: 'other', count: 0 },
    ]);
  });
  it('search affects facets while the facet itself does not', () => {
    expect(reportOptions(exams, { ...reportDefaults, search: 'toán a', semesterId: 'two' }, 'semesterId')).toEqual([
      { value: 'one', label: 'one', count: 1 }, { value: 'two', label: 'two', count: 0 },
    ]);
  });
});
