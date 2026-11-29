import { useId, useState, type KeyboardEvent, type ReactNode } from 'react';
import { X } from 'lucide-react';

export type SubjectOption = { id: string; code: string; name: string };
export const fold = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
export function subjectCatalogHref() {
  if (typeof window === 'undefined') return '/admin/subjects';
  const url = new URL('/admin/subjects', window.location.origin);
  if (url.hostname.startsWith('admin.')) url.hostname = url.hostname.slice(6);
  if (url.port === '5175') url.port = '5174';
  return url.href;
}
export function filterSubjects(subjects: SubjectOption[], query: string) {
  const key = fold(query);
  return subjects.filter(subject => fold(`${subject.code} ${subject.name}`).includes(key));
}
export function selectOnEnter(event: Pick<KeyboardEvent, 'key' | 'preventDefault'>, results: SubjectOption[], select: (id: string) => void) {
  if (event.key !== 'Enter') return;
  event.preventDefault();
  if (results.length === 1) select(results[0].id);
}

export function SubjectPicker({ subjects, value, onChange, locked = [], loading, disabled, label, hint, emptyCatalogHint, name, compact }: {
  subjects: SubjectOption[]; value: string[]; onChange: (ids: string[]) => void;
  locked?: SubjectOption[]; loading?: boolean; disabled?: boolean; label: string; hint?: string;
  emptyCatalogHint?: ReactNode; name?: string; compact?: boolean;
}) {
  const id = useId();
  const [query, setQuery] = useState('');
  const lockedIds = new Set(locked.map(subject => subject.id));
  const selected = [...new Set(value)].filter(subjectId => !lockedIds.has(subjectId));
  const filtered = filterSubjects(subjects, query);
  function add(subjectId: string) {
    if (!disabled && !loading && !lockedIds.has(subjectId) && !selected.includes(subjectId) && selected.length < 50) onChange([...selected, subjectId]);
  }
  return <div className={`subject-picker${compact ? ' is-compact' : ''}`} aria-busy={loading}>
    <span id={`${id}-label`} className="subject-label">{label}</span>
    {hint && <p className="subject-hint" id={`${id}-hint`}>{hint}</p>}
    <div className="subject-chips">
      {locked.map(subject => <span key={subject.id} className="subject-chip is-locked"><strong>{subject.code}</strong> {subject.name} · đã có</span>)}
      {selected.map(subjectId => {
        const subject = subjects.find(item => item.id === subjectId);
        return subject && <span key={subjectId} className="subject-chip"><strong>{subject.code}</strong> {subject.name}<button type="button" disabled={disabled || loading} aria-label={`Bỏ môn ${subject.code}`} onClick={() => onChange(selected.filter(item => item !== subjectId))}><X size={14} strokeWidth={2.25} aria-hidden="true" /></button></span>;
      })}
    </div>
    {name && selected.map(subjectId => <input key={subjectId} type="hidden" name={name} value={subjectId} />)}
    {loading ? <div role="status" aria-label="Đang tải môn học" className="subject-skeleton"><span /><span /><span /></div> : !subjects.length ? <p>Chưa có môn học nào. {emptyCatalogHint ?? <a href={subjectCatalogHref()} target="_blank" rel="noreferrer">Thêm môn ở trang Môn học.</a>}</p> : <>
      <label className="subject-search-label" htmlFor={`${id}-search`}>Tìm theo mã hoặc tên môn</label>
      <input id={`${id}-search`} type="search" value={query} disabled={disabled} onChange={event => setQuery(event.target.value)} onKeyDown={event => selectOnEnter(event, filtered, add)} />
      <fieldset className="subject-options" disabled={disabled} aria-labelledby={`${id}-label`} aria-describedby={hint ? `${id}-hint` : undefined}>
        <legend className="subject-search-label">Danh sách môn học</legend>
        {filtered.map(subject => <label key={subject.id} className="subject-option"><input type="checkbox" checked={lockedIds.has(subject.id) || selected.includes(subject.id)} disabled={lockedIds.has(subject.id) || (!selected.includes(subject.id) && selected.length >= 50)} onChange={event => event.target.checked ? add(subject.id) : onChange(selected.filter(item => item !== subject.id))} /><span><strong>{subject.code}</strong> {subject.name}{lockedIds.has(subject.id) ? ' · đã có' : ''}</span></label>)}
        {!filtered.length && <p>Không tìm thấy môn phù hợp.</p>}
      </fieldset>
    </>}
    <p className="subject-hint" aria-live="polite">Đã chọn {selected.length} môn{locked.length ? ` · ${locked.length} môn đã có` : ''}</p>
  </div>;
}
