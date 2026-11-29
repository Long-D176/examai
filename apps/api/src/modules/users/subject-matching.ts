import { fold } from './student-import';
export type SubjectOption = { id: string; code: string; name: string };
export type MatchedSubject = SubjectOption & { source: 'file' | 'manual' | 'bulk' };
export type SubjectIssue = { token: string; kind: 'unknown' | 'ambiguous'; candidates?: SubjectOption[] };

/** Lập chỉ mục một lần cho mỗi preview, ưu tiên mã rồi nguyên tên. */
export function subjectMatcher(catalog: SubjectOption[]) {
  const byCode = new Map(catalog.map(subject => [subject.code.toUpperCase(), subject]));
  const byName = new Map<string, SubjectOption[]>();
  for (const subject of catalog) byName.set(fold(subject.name), [...(byName.get(fold(subject.name)) ?? []), subject]);
  function match(token: string, split = true): { subjects: SubjectOption[]; issues: SubjectIssue[] } {
    const code = byCode.get(token.trim().toUpperCase());
    if (code) return { subjects: [code], issues: [] };
    const names = byName.get(fold(token)) ?? [];
    if (names.length === 1) return { subjects: names, issues: [] };
    if (names.length > 1) return { subjects: [], issues: [{ token, kind: 'ambiguous', candidates: names }] };
    if (split && token.includes(',')) {
      const parts = token.split(',').map(part => part.trim());
      const matches = parts.map(part => match(part, false));
      if (parts.every(Boolean) && matches.every(result => !result.issues.length)) return { subjects: matches.flatMap(result => result.subjects), issues: [] };
    }
    return { subjects: [], issues: [{ token, kind: 'unknown' }] };
  }
  return match;
}
