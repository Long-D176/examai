import { cloneElement, useEffect, useId, useLayoutEffect, useRef, useState, type ReactElement, type ReactNode } from 'react';
import './hint.css';

/** Lần cuối một tooltip đóng: rê sang nút bên cạnh trong khoảng này thì hiện ngay (transitions.dev 17 — "travels between triggers"). */
let lastHiddenAt = 0;
const OPEN_DELAY = 350;
const WARM_WINDOW = 600;
const GAP = 8;
const EDGE = 16;

/**
 * Tooltip giải thích cho một nút. Hiện khi rê chuột (có độ trễ) hoặc khi focus bằng bàn phím; Esc, bấm, cuộn hay rời chuột thì tắt ngay.
 * Bong bóng dùng position: fixed nên không bị khung `overflow: hidden` cắt; tự lật xuống dưới khi sát mép trên và không tràn ngang.
 * Nội dung chỉ bổ sung — hộp xác nhận vẫn nói lại cơ chế cho người dùng cảm ứng.
 */
export function Hint({ content, children }: { content: ReactNode; children: ReactElement<{ 'aria-describedby'?: string }> }) {
  const id = useId();
  const anchor = useRef<HTMLDivElement>(null);
  const bubble = useRef<HTMLDivElement>(null);
  const timer = useRef<number | undefined>(undefined);
  const [open, setOpen] = useState(false);
  const [place, setPlace] = useState<{ top: number; left: number; below: boolean } | null>(null);

  function show(delayed: boolean) {
    window.clearTimeout(timer.current);
    const warm = Date.now() - lastHiddenAt < WARM_WINDOW;
    timer.current = window.setTimeout(() => setOpen(true), delayed && !warm ? OPEN_DELAY : 0);
  }
  function hide() {
    window.clearTimeout(timer.current);
    setOpen((was) => { if (was) lastHiddenAt = Date.now(); return false; });
  }

  useLayoutEffect(() => {
    if (!open) { setPlace(null); return; }
    const a = (anchor.current!.firstElementChild ?? anchor.current!).getBoundingClientRect();
    const b = bubble.current!.getBoundingClientRect();
    const below = a.top - GAP - b.height < EDGE;
    const left = Math.min(Math.max(a.left + a.width / 2 - b.width / 2, EDGE), window.innerWidth - EDGE - b.width);
    setPlace({ top: below ? a.bottom + GAP : a.top - GAP - b.height, left, below });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') hide(); };
    document.addEventListener('keydown', onKey);
    window.addEventListener('scroll', hide, true);
    window.addEventListener('resize', hide);
    return () => { document.removeEventListener('keydown', onKey); window.removeEventListener('scroll', hide, true); window.removeEventListener('resize', hide); };
  }, [open]);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  return <div
    ref={anchor}
    className="hint-anchor"
    onPointerEnter={(event) => { if (event.pointerType === 'mouse') show(true); }}
    onPointerLeave={hide}
    onPointerDown={hide}
    onFocus={(event) => { if ((event.target as HTMLElement).matches(':focus-visible')) show(false); }}
    onBlur={hide}
  >
    {cloneElement(children, { 'aria-describedby': id })}
    <div
      ref={bubble}
      id={id}
      role="tooltip"
      className={`hint-bubble${open && place ? ' is-open' : ''}${place?.below ? ' is-below' : ''}`}
      style={place ? { top: place.top, left: place.left } : undefined}
    >{content}</div>
  </div>;
}
