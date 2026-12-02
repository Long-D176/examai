import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../../api';
import type { AttemptProctoring } from '../../types';
import { IdleTracker } from './idle-tracker';

/**
 * Bộ thu tín hiệu giám sát trong phòng thi (nhóm A, A2, B, C, D của docs/ANTI_CHEAT_PLAN.md).
 * Mọi tín hiệu chỉ là bằng chứng phụ: server tự ghi IP/thiết bị/heartbeat và tự thực thi giới hạn rời bài.
 */
type QueuedEvent = { clientEventId: string; type: string; clientTime: string; metadata?: Record<string, unknown> };
type IngestResult = { leave_count?: number; max_tab_switches?: number | null; auto_submitted?: boolean };
type HeartbeatResult = { superseded?: boolean; leave_count?: number; status?: string; frozen?: boolean };

export type ProctorState = {
  leaveCount: number;
  maxTabSwitches: number | null;
  superseded: boolean;
  nudge: boolean;
  fullscreenNeeded: boolean;
  warning: string | null;
};

type Options = {
  attemptId: string | undefined;
  client: string;
  policy: AttemptProctoring | undefined;
  active: boolean;
  /** câu đang xem và số từ (ngưỡng đứng yên theo độ dài câu) */
  question: { id: string; words: number } | undefined;
  /** hộp thoại (xác nhận nộp bài) đang mở: không tính đứng yên */
  modalOpen: boolean;
  /** server đã thu bài (vượt giới hạn rời bài) hoặc bài không còn ở trạng thái làm */
  onEnded: () => void;
};

const FLUSH_MS = 3_000;
const HEARTBEAT_MS = 15_000;
const BATCH = 50;
/** Chống dồn sự kiện lặp: tối đa một lần trong khoảng (ms) cho từng mã. */
const THROTTLE: Record<string, number> = { TEXT_SELECT: 10_000, MOUSE_LEAVE: 10_000, CONTEXT_MENU: 2_000, SHORTCUT: 2_000, RESIZE_SMALL: 30_000, DEVTOOLS_OPEN: 60_000, ZOOM_CHANGE: 30_000, PASTE: 1_000, COPY: 1_000, CUT: 1_000, DRAG_TEXT: 2_000, SCREENSHOT_KEY: 2_000, DEVTOOLS_KEY: 2_000, PRINT_ATTEMPT: 2_000, SAVE_ATTEMPT: 2_000, MOUSE_STILL: 30_000 };
const WARN: Record<string, string> = {
  TAB_HIDDEN: 'Bạn vừa rời khỏi trang bài thi. Hành vi này được ghi nhận.',
  WINDOW_BLUR: 'Cửa sổ bài thi vừa mất focus. Hành vi này được ghi nhận.',
  COPY: 'Không được sao chép nội dung đề thi.', CUT: 'Không được sao chép nội dung đề thi.', PASTE: 'Không được dán nội dung vào bài thi.',
  PRINT_ATTEMPT: 'Không được in trang bài thi.', SAVE_ATTEMPT: 'Không được lưu trang bài thi.', DEVTOOLS_KEY: 'Phím tắt này bị chặn trong khi thi.',
  CONTEXT_MENU: 'Menu chuột phải bị tắt trong khi thi.', FULLSCREEN_EXIT: 'Bạn đã thoát toàn màn hình. Hãy quay lại chế độ toàn màn hình để tiếp tục.',
  RESIZE_SMALL: 'Cửa sổ bài thi đang nhỏ. Bạn có thể mở rộng cửa sổ để dễ theo dõi đề.',
  DEVTOOLS_OPEN: 'Kích thước khung hiển thị thay đổi. Nếu đang mở công cụ phát triển, hãy đóng để tiếp tục làm bài.',
};

/** Chỉ coi là toàn màn hình khi trình duyệt xác nhận qua API Fullscreen. */
export function isFullscreen() {
  return Boolean(document.fullscreenElement);
}
export function fullscreenSupported() {
  return document.fullscreenEnabled !== false && typeof document.documentElement.requestFullscreen === 'function';
}
/** Gọi trong chính sự kiện bấm nút (trình duyệt chỉ cho vào toàn màn hình khi có thao tác của người dùng). */
export function requestExamFullscreen() {
  if (isFullscreen()) return Promise.resolve(true);
  if (!fullscreenSupported()) return Promise.resolve(false);
  return document.documentElement.requestFullscreen({ navigationUI: 'hide' }).then(() => true, () => false);
}

export function instanceId() {
  return typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

let tabId: string | undefined;
export function attemptTabId() {
  if (tabId) return tabId;
  tabId = instanceId();
  try {
    const key = 'examai-attempt-tab';
    const navigation = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
    const previous = sessionStorage.getItem(key);
    if (navigation?.type === 'reload' && previous) tabId = previous;
    else sessionStorage.setItem(key, tabId);
  } catch { /* Trình duyệt có thể tắt bộ nhớ phiên. */ }
  return tabId;
}

export function useProctor({ attemptId, client, policy, active, question, modalOpen, onEnded }: Options) {
  const enabled = Boolean(attemptId && policy && policy.level !== 'OFF' && active);
  const [state, setState] = useState<ProctorState>({ leaveCount: policy?.leave_count ?? 0, maxTabSwitches: policy?.max_tab_switches ?? null, superseded: false, nudge: false, fullscreenNeeded: false, warning: null });

  const queue = useRef<QueuedEvent[]>([]);
  const lastSent = useRef(new Map<string, number>());
  const flushing = useRef<Promise<void> | null>(null);
  const idle = useRef<IdleTracker | null>(null);
  const questionRef = useRef(question);
  const onEndedRef = useRef(onEnded);
  const pausedRef = useRef(false);
  const openedAttempt = useRef('');
  const modalRef = useRef(modalOpen);
  useEffect(() => { questionRef.current = question; onEndedRef.current = onEnded; modalRef.current = modalOpen; });

  const emit = useCallback((type: string, metadata?: Record<string, unknown>) => {
    const now = Date.now();
    const gap = THROTTLE[type];
    if (gap && now - (lastSent.current.get(type) ?? 0) < gap) return;
    lastSent.current.set(type, now);
    queue.current.push({ clientEventId: instanceId(), type, clientTime: new Date(now).toISOString(), metadata });
    if (WARN[type]) setState((s) => ({ ...s, warning: WARN[type] }));
  }, []);

  const flush = useCallback((keepalive = false) => {
    if (!attemptId || !queue.current.length || flushing.current || !navigator.onLine) return flushing.current ?? Promise.resolve();
    const batch = queue.current.splice(0, BATCH);
    flushing.current = api<IngestResult>(`/attempts/${attemptId}/events/batch`, { method: 'POST', headers: { 'x-exam-client': client }, keepalive, body: JSON.stringify({ events: batch }) })
      .then((result) => {
        setState((s) => ({ ...s, leaveCount: result.leave_count ?? s.leaveCount, maxTabSwitches: result.max_tab_switches ?? s.maxTabSwitches }));
        if (result.auto_submitted) onEndedRef.current();
      })
      .catch((error: { status?: number }) => {
        // Lỗi mạng: trả lại hàng đợi để gửi lần sau. Lỗi 4xx (đầy giới hạn, dữ liệu sai): bỏ lô để không lặp mãi.
        if (!error?.status || error.status >= 500) queue.current.unshift(...batch);
      })
      .finally(() => { flushing.current = null; });
    return flushing.current;
  }, [attemptId, client]);

  const heartbeat = useCallback(async () => {
    if (!attemptId) return;
    try {
      const result = await api<HeartbeatResult>(`/attempts/${attemptId}/heartbeat`, { method: 'POST', body: JSON.stringify({ clientInstanceId: client, visible: document.visibilityState === 'visible', focused: document.hasFocus() }) });
      setState((s) => ({ ...s, superseded: Boolean(result.superseded), leaveCount: result.leave_count ?? s.leaveCount }));
      if (result.status && result.status !== 'IN_PROGRESS') onEndedRef.current();
      if (result.frozen || result.superseded) onEndedRef.current();
    } catch { /* heartbeat lỗi không làm gián đoạn bài thi; server ghi HEARTBEAT_GAP */ }
  }, [attemptId, client]);

  // Câu hiện tại: đổi câu thì cho thời gian đọc đề trước khi tính đứng yên.
  useEffect(() => { idle.current?.setQuestion(question?.id, question?.words ?? 0, Date.now()); }, [question?.id, question?.words]);
  useEffect(() => { idle.current?.setPaused(modalOpen || pausedRef.current, Date.now()); }, [modalOpen]);

  useEffect(() => {
    if (!enabled || !policy || !attemptId) return;
    const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches && !matchMedia('(pointer: fine)').matches;
    const tracker = new IdleTracker({ thresholdSec: policy.idle_threshold_sec, nudgeAfterSec: policy.idle_nudge ? Math.max(90, policy.idle_threshold_sec * 2) : null, coarsePointer: coarse }, Date.now());
    tracker.setQuestion(questionRef.current?.id, questionRef.current?.words ?? 0, Date.now());
    idle.current = tracker;
    const qid = () => questionRef.current?.id;
    let awaySince: number | null = null;
    /** Đang ở ngoài toàn màn hình (bị che đề) kể từ thời điểm này. */
    let fullscreenOutSince: number | null = null;
    let blurSince: number | null = null;
    let offlineSince: number | null = null;
    let lastRatio = window.devicePixelRatio;
    const away = policy.away_threshold_sec * 1000;
    const block = policy.block_copy_paste;

    const pushIdle = (events: ReturnType<IdleTracker['tick']>) => {
      for (const event of events) emit(event.type, { idleMs: event.idleMs, questionId: event.questionId });
      setState((s) => (s.nudge === tracker.nudging ? s : { ...s, nudge: tracker.nudging }));
    };
    // Hộp thoại nộp bài đang mở cũng tính là tạm dừng, kể cả khi cửa sổ vừa có focus lại.
    const setPaused = (paused: boolean) => { pausedRef.current = paused; tracker.setPaused(paused || modalRef.current || fullscreenOutSince !== null, Date.now()); };

    // ----- Môi trường lúc vào thi -----
    const reopenKey = `examai-open-${attemptId}`;
    if (openedAttempt.current !== attemptId) {
      openedAttempt.current = attemptId;
      try {
        if (sessionStorage.getItem(reopenKey)) { emit('PAGE_RELOAD'); void flush(true); }
        sessionStorage.setItem(reopenKey, '1');
      } catch { /* chế độ riêng tư */ }
    }
    try { if (sessionStorage.getItem(`examai-consent-${attemptId}`) || sessionStorage.getItem('examai-consent-pending')) { emit('CONSENT_ACCEPTED'); sessionStorage.removeItem('examai-consent-pending'); sessionStorage.setItem(`examai-consent-${attemptId}`, '1'); } } catch { /* bỏ qua */ }
    if (navigator.webdriver) emit('AUTOMATION');
    try { if (window.top !== window.self) emit('IFRAME_EMBED'); } catch { emit('IFRAME_EMBED'); }
    if ((screen as Screen & { isExtended?: boolean }).isExtended) emit('MULTI_MONITOR');
    emit('CLIENT_FINGERPRINT', { lang: navigator.language, tz: Intl.DateTimeFormat().resolvedOptions().timeZone, screen: `${screen.width}x${screen.height}`, viewport: `${innerWidth}x${innerHeight}`, dpr: devicePixelRatio, cores: navigator.hardwareConcurrency ?? null, touch: navigator.maxTouchPoints ?? 0 });

    // ----- A. Rời khỏi phòng thi -----
    const onVisibility = () => {
      const now = Date.now();
      if (document.visibilityState === 'hidden') { awaySince = now; emit('TAB_HIDDEN', { questionId: qid() }); setPaused(true); void flush(true); return; }
      const awayMs = awaySince ? now - awaySince : 0;
      awaySince = null;
      emit('TAB_VISIBLE', { awayMs });
      if (awayMs >= away) emit('LONG_AWAY', { awayMs, questionId: qid() });
      setPaused(!document.hasFocus());
      void heartbeat();
    };
    const onBlur = () => {
      // Chuyển tab cũng phát blur: đợi visibilitychange để không đếm hai lần một lần rời bài.
      window.setTimeout(() => {
        if (document.visibilityState !== 'visible' || document.hasFocus()) return;
        blurSince = Date.now(); emit('WINDOW_BLUR', { questionId: qid() }); setPaused(true);
      }, 150);
    };
    const onFocus = () => {
      if (blurSince !== null) {
        const awayMs = Date.now() - blurSince; blurSince = null;
        emit('WINDOW_FOCUS', { awayMs });
        if (awayMs >= away) emit('LONG_AWAY', { awayMs, questionId: qid() });
      }
      if (document.visibilityState === 'visible') setPaused(false);
    };
    // Bắt buộc toàn màn hình: ra ngoài thì che đề, ghi thời điểm ra và thời gian ở ngoài khi quay lại.
    const mustFullscreen = policy.require_fullscreen && fullscreenSupported();
    const onFullscreen = () => {
      if (!mustFullscreen) return;
      const inside = isFullscreen();
      if (!inside && fullscreenOutSince === null) {
        fullscreenOutSince = Date.now();
        emit('FULLSCREEN_EXIT', { questionId: qid() });
        setPaused(true);
        setState((s) => ({ ...s, fullscreenNeeded: true }));
      } else if (inside && fullscreenOutSince !== null) {
        const outMs = Date.now() - fullscreenOutSince;
        fullscreenOutSince = null;
        emit('FULLSCREEN_ENTER', { outMs });
        if (outMs >= away) emit('LONG_AWAY', { awayMs: outMs, reason: 'fullscreen', questionId: qid() });
        setPaused(document.visibilityState !== 'visible' || !document.hasFocus());
        setState((s) => ({ ...s, fullscreenNeeded: false }));
      }
    };
    const onMouseLeave = (event: MouseEvent) => {
      if (event.relatedTarget) return;
      emit('MOUSE_LEAVE', { edge: event.clientY <= 0 ? 'top' : event.clientX <= 0 ? 'left' : event.clientX >= innerWidth - 1 ? 'right' : 'bottom' });
    };
    const onPageHide = () => { emit('PAGE_UNLOAD'); void flush(true); };

    // ----- A2. Không tương tác -----
    const onMouseInput = () => pushIdle(tracker.input('mouse', Date.now()));
    const onOtherInput = () => pushIdle(tracker.input('other', Date.now()));

    // ----- B. Sao chép / trích xuất -----
    const inExam = (target: EventTarget | null) => target instanceof Node && Boolean((target instanceof Element ? target : target.parentElement)?.closest('.attempt-page'));
    const onClipboard = (type: 'COPY' | 'CUT' | 'PASTE') => (event: ClipboardEvent) => {
      if (!inExam(event.target)) return;
      const text = type === 'PASTE' ? event.clipboardData?.getData('text') ?? '' : String(document.getSelection() ?? '');
      emit(type, { length: text.length, questionId: qid() });
      if (block) event.preventDefault();
    };
    const onCopy = onClipboard('COPY'); const onCut = onClipboard('CUT'); const onPaste = onClipboard('PASTE');
    const onContextMenu = (event: MouseEvent) => { if (!inExam(event.target)) return; emit('CONTEXT_MENU'); if (block) event.preventDefault(); };
    const onDragStart = (event: DragEvent) => { if (!inExam(event.target)) return; emit('DRAG_TEXT'); if (block) event.preventDefault(); };
    const onSelection = () => { const length = String(document.getSelection() ?? '').trim().length; if (length > 20) emit('TEXT_SELECT', { length, questionId: qid() }); };
    const onBeforePrint = () => emit('PRINT_ATTEMPT');
    const onKeyDown = (event: KeyboardEvent) => {
      onOtherInput();
      const key = event.key.toLowerCase();
      const mod = event.ctrlKey || event.metaKey;
      const deny = (type: string) => { emit(type, { key: `${mod ? 'Ctrl+' : ''}${event.shiftKey ? 'Shift+' : ''}${event.altKey ? 'Alt+' : ''}${event.key}` }); event.preventDefault(); };
      if (mod && key === 'p') return deny('PRINT_ATTEMPT');
      if (mod && key === 's') return deny('SAVE_ATTEMPT');
      if (key === 'f12' || (mod && event.shiftKey && ['i', 'j', 'c', 'k'].includes(key)) || (event.metaKey && event.altKey && ['i', 'j', 'c', 'u'].includes(key)) || (mod && key === 'u')) return deny('DEVTOOLS_KEY');
      if (event.metaKey && event.shiftKey && ['3', '4', '5', 's'].includes(key)) return emit('SCREENSHOT_KEY', { key: event.key });
      if ((mod && ['t', 'n', 'w', 'tab'].includes(key)) || (event.altKey && key === 'tab') || key === 'meta' || key === 'os') emit('SHORTCUT', { key: event.key });
    };
    const onKeyUp = (event: KeyboardEvent) => { if (event.key === 'PrintScreen') emit('SCREENSHOT_KEY', { key: 'PrintScreen' }); };

    // ----- C. Môi trường -----
    const onResize = () => {
      onFullscreen();
      if (innerWidth < screen.availWidth * 0.7 || innerHeight < screen.availHeight * 0.6) emit('RESIZE_SMALL', { viewport: `${innerWidth}x${innerHeight}`, screen: `${screen.availWidth}x${screen.availHeight}` });
      if (devicePixelRatio !== lastRatio) { emit('ZOOM_CHANGE', { from: lastRatio, to: devicePixelRatio }); lastRatio = devicePixelRatio; }
    };
    const checkDevtools = () => {
      // Ước lượng: khung DevTools gắn vào cửa sổ làm chênh outer/inner lớn. Không chắc chắn nên chỉ mức trung bình.
      const zoom = devicePixelRatio / (lastRatio || 1);
      if ((outerWidth - innerWidth * zoom > 200 || outerHeight - innerHeight * zoom > 260) && document.visibilityState === 'visible') emit('DEVTOOLS_OPEN', { dw: outerWidth - innerWidth, dh: outerHeight - innerHeight });
    };
    const seenTags = new Set<string>();
    const observer = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        if (mutation.type === 'attributes' && mutation.target === document.documentElement) {
          if (/translated-/.test(document.documentElement.className) && !lastSent.current.has('TRANSLATE_USED')) emit('TRANSLATE_USED', { lang: document.documentElement.lang });
          continue;
        }
        for (const node of mutation.addedNodes) {
          if (!(node instanceof Element)) continue;
          const tag = node.tagName.toLowerCase();
          // Ứng dụng không dùng thẻ tùy biến hay iframe: thẻ lạ là do tiện ích trình duyệt chèn vào.
          if ((tag.includes('-') || tag === 'iframe') && !seenTags.has(tag)) { seenTags.add(tag); emit('EXTENSION_DOM', { tag }); }
        }
      }
    });
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'lang'] });
    observer.observe(document.body, { childList: true, subtree: true });

    // ----- D. Mạng -----
    const onOffline = () => { offlineSince = Date.now(); emit('NETWORK_OFFLINE'); };
    const onOnline = () => { emit('NETWORK_ONLINE', { offlineMs: offlineSince ? Date.now() - offlineSince : null }); offlineSince = null; void flush(); void heartbeat(); };

    const listeners: [EventTarget, string, EventListener, AddEventListenerOptions?][] = [
      [document, 'visibilitychange', onVisibility as EventListener], [window, 'blur', onBlur as EventListener], [window, 'focus', onFocus as EventListener],
      [document, 'fullscreenchange', onFullscreen as EventListener], [document.documentElement, 'mouseleave', onMouseLeave as EventListener], [window, 'pagehide', onPageHide as EventListener],
      [window, 'mousemove', onMouseInput as EventListener, { passive: true }], [window, 'wheel', onOtherInput as EventListener, { passive: true }], [window, 'scroll', onOtherInput as EventListener, { passive: true, capture: true }],
      [window, 'pointerdown', onOtherInput as EventListener, { passive: true }], [window, 'touchstart', onOtherInput as EventListener, { passive: true }],
      [document, 'copy', onCopy as EventListener], [document, 'cut', onCut as EventListener], [document, 'paste', onPaste as EventListener],
      [document, 'contextmenu', onContextMenu as EventListener], [document, 'dragstart', onDragStart as EventListener], [document, 'selectionchange', onSelection as EventListener],
      [window, 'beforeprint', onBeforePrint as EventListener], [window, 'keydown', onKeyDown as EventListener, { capture: true }], [window, 'keyup', onKeyUp as EventListener],
      [window, 'resize', onResize as EventListener], [window, 'offline', onOffline as EventListener], [window, 'online', onOnline as EventListener],
    ];
    for (const [target, type, listener, options] of listeners) target.addEventListener(type, listener, options);
    if (document.visibilityState !== 'visible' || !document.hasFocus()) setPaused(true);
    if (policy.require_fullscreen && !fullscreenSupported()) emit('FULLSCREEN_DENIED', { reason: 'unsupported' });
    if (mustFullscreen && !isFullscreen()) { fullscreenOutSince = Date.now(); setPaused(true); setState((s) => ({ ...s, fullscreenNeeded: true })); }

    const tick = window.setInterval(() => pushIdle(tracker.tick(Date.now())), 1_000);
    const flushTimer = window.setInterval(() => void flush(), FLUSH_MS);
    const beat = window.setInterval(() => void heartbeat(), HEARTBEAT_MS);
    const devtools = window.setInterval(checkDevtools, 5_000);
    void heartbeat();
    return () => {
      for (const [target, type, listener, options] of listeners) target.removeEventListener(type, listener, options);
      observer.disconnect();
      window.clearInterval(tick); window.clearInterval(flushTimer); window.clearInterval(beat); window.clearInterval(devtools);
      idle.current = null;
      void flush(true);
    };
  }, [enabled, attemptId, policy, emit, flush, heartbeat]);

  /** Gọi khi thí sinh chọn đáp án: ghi IDLE_THEN_ANSWER nếu vừa hết đứng yên. */
  const noteAnswer = useCallback((questionId: string) => {
    for (const event of idle.current?.answered(questionId, Date.now()) ?? []) emit(event.type, { idleMs: event.idleMs, questionId: event.questionId });
  }, [emit]);
  const dismissNudge = useCallback(() => { idle.current?.input('other', Date.now()); setState((s) => ({ ...s, nudge: false })); }, []);
  const dismissWarning = useCallback(() => setState((s) => ({ ...s, warning: null })), []);
  const enterFullscreen = useCallback(async () => {
    if (!(await requestExamFullscreen())) {
      emit('FULLSCREEN_DENIED', { reason: 'rejected' });
      return false;
    }
    return isFullscreen();
  }, [emit]);


  return { state, enabled, clientInstanceId: client, noteAnswer, dismissNudge, dismissWarning, enterFullscreen, flush };
}
