import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import { fold } from '../../SubjectPicker';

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

/** Ô chọn môn có tìm kiếm theo tên (không phân biệt hoa thường và dấu). */
export function SubjectFilter({ subjects, value, onChange }: { subjects: { id: string; name: string; code?: string }[]; value: string; onChange: (id: string) => void }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const trigger = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const key = fold(query);
  // Hai môn trùng tên thì kèm mã môn để phân biệt.
  const labelled = subjects.map((subject) => ({ id: subject.id, name: subject.code && subjects.some((other) => other.id !== subject.id && other.name === subject.name) ? `${subject.name} (${subject.code})` : subject.name }));
  const matches = labelled.filter((subject) => fold(subject.name).includes(key));
  const options = key ? matches : [{ id: '', name: 'Tất cả' }, ...matches];
  const selectedName = labelled.find((subject) => subject.id === value)?.name ?? 'Tất cả';

  useEffect(() => { if (open) list.current?.children[active]?.scrollIntoView({ block: 'nearest' }); }, [open, active]);

  function show() {
    setQuery('');
    setActive(Math.max(0, subjects.findIndex((subject) => subject.id === value) + 1));
    setOpen(true);
  }
  function close() {
    setOpen(false);
    trigger.current?.focus();
  }
  function choose(subjectId: string) {
    close();
    onChange(subjectId);
  }
  function onKeyDown(event: KeyboardEvent) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setActive((index) => Math.min(options.length - 1, Math.max(0, index + step)));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const option = options[active];
      if (option) choose(option.id);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      close();
    }
  }

  return <div className="subject-filter" onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}>
    <span id={`${id}-label`}>Môn học</span>
    <button ref={trigger} type="button" className="subject-filter-trigger" aria-haspopup="listbox" aria-expanded={open} aria-labelledby={`${id}-label ${id}-value`} onClick={() => (open ? close() : show())}>
      <span id={`${id}-value`}>{selectedName}</span><ChevronDown size={16} aria-hidden="true" />
    </button>
    {open && <div className="subject-filter-popup">
      <input type="search" role="combobox" autoFocus autoComplete="off" aria-label="Tìm môn học" aria-expanded="true" aria-controls={`${id}-list`} aria-activedescendant={options[active] ? `${id}-option-${active}` : undefined} placeholder="Tìm tên môn..." value={query} onChange={(event) => { setQuery(event.target.value); setActive(0); }} onKeyDown={onKeyDown} />
      {/* preventDefault giữ focus ở ô tìm kiếm, tránh onBlur đóng danh sách trước khi nhận được click. */}
      <ul ref={list} id={`${id}-list`} role="listbox" tabIndex={-1} aria-labelledby={`${id}-label`} onMouseDown={(event) => event.preventDefault()}>
        {options.map((option, index) => <li key={option.id} id={`${id}-option-${index}`} role="option" aria-selected={option.id === value} className={index === active ? 'active' : undefined} onMouseMove={() => setActive(index)} onClick={() => choose(option.id)}><span>{option.name}</span>{option.id === value && <Check size={16} aria-hidden="true" />}</li>)}
      </ul>
      {!options.length && <p role="status">Không tìm thấy môn phù hợp.</p>}
    </div>}
  </div>;
}
