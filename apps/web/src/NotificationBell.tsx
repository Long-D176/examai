import { createPortal } from 'react-dom';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Bell, CalendarClock, CheckCheck, CircleCheck, ClipboardList, FileQuestion, Pause, Play, Sparkles, UserMinus, UserPlus, X } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { notificationsApi } from './api';
import type { NotificationItem, User } from './types';
import { notificationBadge, notificationTime, notificationToday } from './notification-format';

const icons = { EXAM_PUBLISHED: ClipboardList, EXAM_REMINDER: CalendarClock, EXAM_ADMISSION_PAUSED: Pause, EXAM_ADMISSION_RESUMED: Play, EXAM_CLOSED: ClipboardList, ATTEMPT_RECORDED: CircleCheck, RESULTS_PUBLISHED: CircleCheck, PAPER_ASSIGNED: UserPlus, PAPER_UNASSIGNED: UserMinus, CANDIDATE_REVOKED: UserMinus, CANDIDATE_RESTORED: UserPlus, QUESTION_REVIEW_REQUESTED: FileQuestion, QUESTION_APPROVED: CircleCheck, QUESTION_REJECTED: FileQuestion, AI_JOB_FINISHED: Sparkles };
const safeLink = (link: string) => /^\/(?:student\/exams\/[^/?#]+|student\/history|lecturer\/exams\/[^/?#]+|lecturer\/questions(?:\?[^#]*)?|lecturer\/ai-questions)$/.test(link);

export function NotificationBell({ user, mobile }: { user: User; mobile: boolean }) {
  const [position, setPosition] = useState({ top: 0, left: 0 });
  const navigate = useNavigate();
  const [count, setCount] = useState(0);
  const [previousCount, setPreviousCount] = useState(0);
  const countRef = useRef(0);
  const [announcement, setAnnouncement] = useState('');
  const [open, setOpen] = useState(false);
  const [closing, setClosing] = useState(false);
  const [unread, setUnread] = useState(false);
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [newIds, setNewIds] = useState<Set<string>>(new Set());
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDivElement>(null);
  const active = useRef(true);
  const generation = useRef(0);
  const listRequest = useRef<AbortController | null>(null);
  const mutating = useRef(false);
  const [saving, setSaving] = useState(false);

  const updateCount = useCallback((value: number) => {
    setPreviousCount(countRef.current);
    if (value > countRef.current) setAnnouncement(`Bạn có ${value} thông báo chưa đọc`);
    countRef.current = value;
    setCount(value);
  }, []);
  const load = useCallback(async (next?: string, fresh = false) => {
    listRequest.current?.abort();
    const controller = new AbortController(); listRequest.current = controller;
    const version = ++generation.current;
    setLoading(true); setError('');
    try {
      const result = await notificationsApi.list({ cursor: next, unread, signal: controller.signal });
      if (!active.current || version !== generation.current) return;
      setItems(old => {
        if (fresh) setNewIds(new Set(result.items.filter(n => !old.some(o => o.id === n.id)).map(n => n.id)));
        return next ? [...old, ...result.items.filter(n => !old.some(o => o.id === n.id))] : result.items;
      });
      setCursor(result.nextCursor); updateCount(result.unreadCount);
    } catch { if (active.current && !controller.signal.aborted) setError('Không tải được thông báo.'); }
    finally { if (active.current && version === generation.current) setLoading(false); }
  }, [unread, updateCount]);

  useEffect(() => {
    active.current = true;
    return () => { active.current = false; listRequest.current?.abort(); };
  }, []);
  useEffect(() => {
    let stopped = false; let busy = false; let failures = 0;
    let timer: ReturnType<typeof setTimeout>;
    let request: AbortController | undefined;
    const poll = async () => {
      if (stopped || busy || document.hidden || mutating.current) return;
      busy = true; request = new AbortController();
      const version = generation.current;
      try {
        const result = await notificationsApi.count(request.signal);
        if (!stopped && version === generation.current && !mutating.current) {
          const increased = result.count > countRef.current;
          updateCount(result.count); failures = 0;
          if (increased && open) void load(undefined, true);
        }
      } catch { failures = Math.min(failures + 1, 3); }
      finally { busy = false; }
    };
    const schedule = () => { timer = setTimeout(async () => { await poll(); if (!stopped) schedule(); }, (30_000 + Math.random() * 3000) * 2 ** failures); };
    const focus = () => { void poll(); };
    void poll(); schedule();
    window.addEventListener('focus', focus); document.addEventListener('visibilitychange', focus);
    return () => { stopped = true; clearTimeout(timer); request?.abort(); window.removeEventListener('focus', focus); document.removeEventListener('visibilitychange', focus); };
  }, [user.id, open, load, updateCount]);
  useEffect(() => { if (open) { setItems([]); setCursor(null); void load(); } }, [open, load]);

  useLayoutEffect(() => {
    if (!open || mobile) return;
    const place = () => {
      const rect = button.current?.getBoundingClientRect();
      const sidebarRight = button.current?.closest('.sidebar')?.getBoundingClientRect().right ?? 0;
      const gap = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--move-sm'));
      if (rect) setPosition({ top: rect.top, left: Math.max(rect.right, sidebarRight) + gap });
    };
    place(); window.addEventListener('resize', place); window.addEventListener('scroll', place, true);
    return () => { window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true); };
  }, [open, mobile]);
  useEffect(() => {
    if (!open || !mobile) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = previous; };
  }, [open, mobile]);

  const close = useCallback(() => { setClosing(true); button.current?.focus(); }, []);
  useEffect(() => {
    if (!closing) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const duration = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--dur-quick'));
    const timer = setTimeout(() => { setOpen(false); setClosing(false); button.current?.focus(); }, reduced ? 0 : duration);
    return () => clearTimeout(timer);
  }, [closing]);
  useEffect(() => {
    if (!open || closing) return;
    dialog.current?.focus();
    const outside = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node) && !dialog.current?.contains(event.target as Node)) close(); };
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); close(); }
      if (event.key !== 'Tab') return;
      const nodes = [...(dialog.current?.querySelectorAll<HTMLElement>('button:not(:disabled), a[href]') ?? [])];
      const first = nodes[0], last = nodes.at(-1);
      if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog.current)) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && (document.activeElement === last || document.activeElement === dialog.current)) { event.preventDefault(); first?.focus(); }
    };
    document.addEventListener('pointerdown', outside); document.addEventListener('keydown', key);
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', key); };
  }, [open, closing, close]);

  async function mark(item?: NotificationItem) {
    if (mutating.current) return;
    if (item?.readAt) { close(); if (item.link && safeLink(item.link)) navigate(item.link); return; }
    mutating.current = true; setSaving(true); generation.current++; listRequest.current?.abort();
    const before = items, beforeCount = countRef.current;
    setItems(old => old.map(n => !item || n.id === item.id ? { ...n, readAt: new Date().toISOString() } : n));
    updateCount(item ? Math.max(0, beforeCount - 1) : 0);
    try {
      if (item) await notificationsApi.read(item.id); else await notificationsApi.readAll();
      if (!active.current) return;
      if (item) { close(); if (item.link && safeLink(item.link)) navigate(item.link); }
      else if (unread) void load();
    } catch {
      if (active.current) { setItems(before); updateCount(beforeCount); setError('Chưa đánh dấu đã đọc. Hãy thử lại.'); }
    } finally { mutating.current = false; if (active.current) { setSaving(false); setLoading(false); } }
  }
  const badge = notificationBadge(count), oldBadge = notificationBadge(previousCount);
  return <div className="notification-root" ref={root}>
    <button ref={button} className="icon-button notification-bell" aria-label={count ? `Thông báo, ${count} chưa đọc` : 'Thông báo'} aria-expanded={open && !closing} aria-haspopup="dialog" onClick={() => open ? close() : setOpen(true)}><Bell size={20} />
      {badge && <span className="notification-badge" aria-hidden="true">{[...badge].map((digit, index) => <span key={index} className="notification-digit-slot"><span key={digit} className={digit !== oldBadge[index] ? `notification-digit ${count > previousCount ? 'increasing' : 'decreasing'}` : ''}>{digit}</span></span>)}</span>}
    </button>
    <span className="notification-sr" aria-live="polite">{announcement}</span>
    {open && createPortal(<>
      {mobile && <div className={`notification-scrim${closing ? ' is-closing' : ''}`} aria-hidden="true" onClick={close} />}
      <div style={mobile ? undefined : position} ref={dialog} role="dialog" aria-label="Thông báo" aria-modal="true" tabIndex={-1} className={`notification-popover${closing ? ' is-closing' : ''}`}>
      {mobile && <div className="notification-handle" aria-hidden="true" />}
      <header className="notification-header"><h2>Thông báo</h2><button className="icon-button" aria-label="Đóng thông báo" onClick={close}><X size={18} /></button></header>
      <button className="notification-read-all" disabled={!count || saving} onClick={() => void mark()}><CheckCheck size={16} />Đánh dấu tất cả đã đọc</button>
      <div className="notification-tabs" role="tablist" aria-label="Lọc thông báo">{[false, true].map(value => <button key={String(value)} role="tab" id={`notification-tab-${value}`} aria-selected={unread === value} aria-controls="notification-list" disabled={saving} onKeyDown={event => { if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) { event.preventDefault(); const next = event.key === 'Home' ? false : event.key === 'End' ? true : !value; setUnread(next); document.getElementById(`notification-tab-${next}`)?.focus(); } }} onClick={() => setUnread(value)}>{value ? 'Chưa đọc' : 'Tất cả'}</button>)}</div>
      <div className="notification-list" id="notification-list" role="tabpanel" aria-labelledby={`notification-tab-${unread}`} aria-busy={loading}>
        {error && <div className="notification-state" role="alert"><p>{error}</p><button className="button small" onClick={() => void load()}>Thử lại</button></div>}
        {loading && !items.length ? <div aria-label="Đang tải thông báo" className="notification-skeleton">{[0, 1, 2].map(i => <div key={i} className="skeleton-block" />)}</div> : !items.length && !error ? <div className="notification-state"><Bell size={28} /><h3>Chưa có thông báo nào</h3><p>{unread ? 'Bạn đã đọc hết thông báo.' : user.role === 'STUDENT' ? 'Lịch thi và cập nhật bài làm sẽ xuất hiện ở đây.' : 'Phân công ra đề và cập nhật câu hỏi sẽ xuất hiện ở đây.'}</p></div> : [true, false].map(today => {
          const group = items.filter(n => notificationToday(n.createdAt) === today);
          return group.length > 0 && <section key={String(today)} className="notification-group"><h3>{today ? 'Hôm nay' : 'Trước đó'}</h3>{group.map(item => {
            const Icon = icons[item.type] ?? Bell;
            const tone = /PAUSED|CLOSED|REVOKED|UNASSIGNED|REJECTED/.test(item.type) ? 'warning' : /RECORDED|RESULTS|APPROVED|RESTORED/.test(item.type) ? 'success' : 'info';
            return <button key={item.id} disabled={saving} className={`notification-item ${item.readAt ? '' : 'is-unread'} ${newIds.has(item.id) ? 'is-new' : ''}`} onClick={() => void mark(item)}><span className={`notification-icon ${tone}`}><Icon size={19} /></span><span className="notification-copy"><span className="notification-title">{item.title}{!item.readAt && <span className="notification-dot" aria-label="Chưa đọc" />}</span><span className="notification-body">{item.body}</span><time dateTime={item.createdAt}>{notificationTime(item.createdAt)}</time></span></button>;
          })}</section>;
        })}
        {cursor && <button className="notification-more" disabled={loading || saving} onClick={() => void load(cursor)}>{loading ? 'Đang tải…' : 'Xem thêm'}</button>}
      </div>
    </div></>, document.body)}
  </div>;
}
