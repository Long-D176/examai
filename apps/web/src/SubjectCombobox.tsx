import { useEffect, useId, useRef, useState, type KeyboardEvent, type Ref } from 'react';
import { Check, ChevronDown, Search } from 'lucide-react';
import { fold } from './SubjectPicker';
import './SubjectCombobox.css';

type Subject = { id: string; name: string; code?: string };
type Props = {
  subjects: Subject[]; value: string; onChange: (id: string) => void;
  label?: string; allLabel?: string; allowAll?: boolean; allValue?: string;
  placeholder?: string; name?: string; required?: boolean; disabled?: boolean;
  ariaLabel?: string; id?: string; hideLabel?: boolean; triggerRef?: Ref<HTMLButtonElement>;
};

/** Chọn một môn, dùng lại cách tìm bỏ dấu và điều hướng của SubjectFilter. */
export function SubjectCombobox({ subjects, value, onChange, label = 'Môn học', allLabel,
  allowAll = Boolean(allLabel), allValue = '', placeholder = 'Chọn môn học', name, required,
  disabled, ariaLabel, id: suppliedId, hideLabel, triggerRef }: Props) {
  const generatedId = useId();
  const id = suppliedId ?? generatedId;
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [position, setPosition] = useState({ left: 0, top: 0, width: 0, maxHeight: 280 });
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const key = fold(query);
  const hasAll = Boolean(allLabel) && allowAll;
  const labelled = subjects.map(subject => ({ ...subject,
    duplicate: subjects.some(other => other.id !== subject.id && other.name === subject.name),
  }));
  const matches = labelled.filter(subject => fold(`${subject.name} ${subject.code ?? ''}`).includes(key));
  const options = !key && hasAll ? [{ id: allValue, name: allLabel ?? 'Tất cả', code: undefined, duplicate: false }, ...matches] : matches;
  const selected = labelled.find(subject => subject.id === value);
  const selectedName = selected ? `${selected.name}${selected.duplicate && selected.code ? ` (${selected.code})` : ''}` : hasAll ? allLabel ?? 'Tất cả' : placeholder;

  useEffect(() => {
    if (!open || disabled) return;
    const place = () => {
      const rect = trigger.current!.getBoundingClientRect();
      const below = window.innerHeight - rect.bottom - 8;
      const above = rect.top - 8;
      const up = below < 220 && above > below;
      const height = Math.min(280, Math.max(80, (up ? above : below) - 64));
      const width = Math.min(Math.max(rect.width, 280), window.innerWidth - 16);
      setPosition({ left: Math.max(8, Math.min(rect.left, window.innerWidth - width - 8)),
        top: up ? Math.max(8, rect.top - height - 72) : rect.bottom + 4, width, maxHeight: height });
    };
    place();
    const outside = (event: PointerEvent) => { if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false); };
    document.addEventListener('pointerdown', outside);
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      document.removeEventListener('pointerdown', outside);
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [open, disabled]);
  useEffect(() => { if (open) list.current?.children[active]?.scrollIntoView({ block: 'nearest' }); }, [open, active]);

  function show() {
    setQuery('');
    setActive(Math.max(0, subjects.findIndex(subject => subject.id === value) + (hasAll ? 1 : 0)));
    setOpen(true);
  }
  function close() { setOpen(false); trigger.current?.focus(); }
  function choose(subjectId: string) { close(); onChange(subjectId); }
  function onKeyDown(event: KeyboardEvent) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      setActive(index => Math.min(options.length - 1, Math.max(0, index + (event.key === 'ArrowDown' ? 1 : -1))));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      if (options[active]) choose(options[active].id);
    } else if (event.key === 'Escape') {
      event.preventDefault(); event.stopPropagation(); close();
    }
  }

  return <div ref={root} className="subject-combobox" onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
  }}>
    <span id={`${id}-label`} className={hideLabel ? 'scb-sr-only' : undefined}>{label}</span>
    {required && <span id={`${id}-required`} className="scb-sr-only">Bắt buộc chọn môn học.</span>}
    {name && <input type="hidden" name={name} value={value} required={required} disabled={disabled} />}
    {/* Hidden inputs do not participate in native constraint validation. This proxy does. */}
    {required && <input className="scb-validation" tabIndex={-1} aria-hidden="true" value={value} required disabled={disabled}
      onChange={() => {}} onInvalid={event => { event.preventDefault(); trigger.current?.focus(); show(); }} />}
    <button ref={node => { trigger.current = node; if (typeof triggerRef === 'function') triggerRef(node); else if (triggerRef) triggerRef.current = node; }}
      id={id} type="button" className="subject-filter-trigger" disabled={disabled} aria-label={ariaLabel}
      aria-labelledby={ariaLabel ? undefined : `${id}-label ${id}-value`} aria-haspopup="listbox" aria-expanded={open && !disabled}
      aria-controls={open && !disabled ? `${id}-list` : undefined} aria-describedby={required ? `${id}-required` : undefined}
      onClick={() => open ? close() : show()} onKeyDown={event => {
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); show(); }
      }}>
      <span id={`${id}-value`}>{selectedName}</span><ChevronDown size={16} aria-hidden="true" />
    </button>
    {open && !disabled && <div className="subject-combobox-popup subject-filter-popup" style={{ left: position.left, top: position.top, width: position.width }}>
      <div className="scb-search"><Search size={16} aria-hidden="true" /><input type="search" role="combobox" autoFocus autoComplete="off"
        aria-label="Tìm môn học" aria-required={required} aria-expanded="true" aria-controls={`${id}-list`} aria-activedescendant={options[active] ? `${id}-option-${active}` : undefined}
        placeholder="Tìm tên hoặc mã môn..." value={query} onChange={event => { setQuery(event.target.value); setActive(0); }} onKeyDown={onKeyDown} /></div>
      <ul ref={list} id={`${id}-list`} role="listbox" tabIndex={-1} aria-labelledby={`${id}-label`} style={{ maxHeight: position.maxHeight }}
        onMouseDown={event => event.preventDefault()}>
        {options.map((option, index) => <li key={option.id} id={`${id}-option-${index}`} role="option" data-subject-id={option.id} aria-selected={option.id === value}
          aria-label={`${option.name}${option.duplicate && option.code ? ` (${option.code})` : ''}`}
          className={index === active ? 'active' : undefined} onMouseMove={() => setActive(index)} onClick={event => { event.preventDefault(); choose(option.id); }}>
          <span>{option.name}</span>{option.code && <small>{option.code}</small>}{option.id === value && <Check className="scb-check" size={16} aria-hidden="true" />}
        </li>)}
      </ul>
      <p role="status" aria-live="polite" className={options.length ? 'scb-sr-only' : 'scb-empty'}>{options.length ? `${matches.length} môn học phù hợp.` : 'Không tìm thấy môn phù hợp.'}</p>
    </div>}
  </div>;
}
