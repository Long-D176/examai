import { FreezeNotice } from './FreezeNotice';
import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Check, CheckCircle2, ChevronLeft, ChevronRight, Clock3, Eye, Flag, Maximize, Send, UserRound, X } from 'lucide-react';
import { useNavigate, useParams } from 'react-router-dom';
import { splitEmbeddedOptions } from '../../question-format';
import { RichContent } from '../../rich-text';
import { api, ApiRequestError } from '../../api';
import { formatDate, formatScore, formatTime, formatDuration } from '../../format';
import type { Attempt, AttemptResult, ErrorProp } from '../../types';
import { useLatest } from '../../hooks';
import { Modal, Notice, PageLoading } from '../../ui';
import { useProctor } from './useProctor';

export function AttemptRoom({ setError }: ErrorProp) {
  const { attemptId = '' } = useParams();
  const navigate = useNavigate();
  const [attempt, setAttempt] = useState<Attempt | null>(null);
  // id tăng mỗi lần để toast hiện lại kể cả khi nội dung trùng lần trước.
  const [freezeToast, setFreezeToast] = useState<{ id: number; text: string } | null>(null);
  const serverFrozen = !!attempt?.frozen;
  const stateRequest = useRef(false);
  const [current, setCurrent] = useState(0);
  const [loadError, setLoadError] = useState('');
  const [resultError, setResultError] = useState('');
  const [reviewFilter, setReviewFilter] = useState<'all' | 'correct' | 'incorrect' | 'blank'>('all');
  const [savedAt, setSavedAt] = useState('');
  const [receipt, setReceipt] = useState<{ status: string; submitted_at?: string } | null>(null);
  const queueRef = useRef(new Map<string, { option: string | null; flagged: boolean; ackOption: string | null; ackFlagged: boolean; revision: number; pending?: Promise<void>; error?: string; retries?: number }>());
  const retryTimers = useRef(new Set<number>());
  const attemptRef = useRef<Attempt | null>(null);
  const frozenRef = useRef(false);
  const clockRef = useRef<{ server: number; monotonic: number; deadline: number } | null>(null);
  const [, setQueueVersion] = useState(0);
  const [seconds, setSeconds] = useState(0);
  const [confirm, setConfirm] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const [result, setResult] = useState<AttemptResult | null>(null);
  const timingRef = useRef<{
    attemptId: string;
    questionId: string;
    startedAt: number;
    reportedSeconds: number;
    pending: Promise<unknown>;
  } | null>(null);
  const activeQuestion = attempt?.questions[current];
  function flushQuestionTime() {
    const tracker = timingRef.current;
    if (attemptRef.current?.frozen || !tracker) return Promise.resolve();
    const elapsedSeconds = Math.floor((performance.now() - tracker.startedAt) / 1000);
    const delta = Math.min(60, elapsedSeconds - tracker.reportedSeconds);
    if (delta < 1) return tracker.pending;
    tracker.pending = tracker.pending
      .then(() =>
        api(`/attempts/${tracker.attemptId}/questions/${tracker.questionId}/time`, {
          method: 'POST',
          keepalive: true,
          body: JSON.stringify({ seconds: delta }),
        }),
      )
      .then(() => { tracker.reportedSeconds += delta; })
      .catch(error => { handleFrozenError(error); });
    return tracker.pending;
  }
  function syncClock(d: Pick<Attempt, 'server_time' | 'deadline_at' | 'frozen' | 'frozen_at'>) {
    clockRef.current = { server: Date.parse((d.frozen ? d.frozen_at : d.server_time) ?? new Date().toISOString()), monotonic: performance.now(), deadline: Date.parse(d.deadline_at) };
    setSeconds(Math.max(0, Math.ceil((clockRef.current.deadline - clockRef.current.server) / 1000)));
  }
  async function loadResult(id: string) {
    try { setResult(await api<AttemptResult>(`/attempts/${id}/result`)); setResultError(''); }
    catch (error) { setResultError((error as Error).message); }
  }
  useEffect(() => {
    let cancelled = false;
    frozenRef.current = false; setAttempt(null); attemptRef.current = null; queueRef.current.clear(); setCurrent(0);
    setLoadError(''); setResult(null); setReceipt(null); setResultError('');
    api<Attempt>(`/attempts/${attemptId}`)
      .then((d) => {
        if (cancelled) return;
        if (!Array.isArray(d.questions) || !d.questions.length || d.questions.some((q) => !q.attempt_question_id || !Array.isArray(q.options))) throw new Error('Dữ liệu câu hỏi không hợp lệ. Hãy tải lại bài thi.');
        setAttempt(d);
        attemptRef.current = d; frozenRef.current = !!d.frozen;
        for (const q of d.questions) queueRef.current.set(q.attempt_question_id, { option: q.selected_option_id, flagged: q.flagged, ackOption: q.selected_option_id, ackFlagged: q.flagged, revision: q.revision });
        syncClock(d);
        if (d.status !== 'IN_PROGRESS')
          void loadResult(attemptId);
      })
      .catch((e) => { if (!cancelled) setLoadError(e.message); });
    const timers = retryTimers.current; // cùng một Set suốt vòng đời trang
    return () => { cancelled = true; frozenRef.current = true; for (const timer of timers) window.clearTimeout(timer); timers.clear(); };
  }, [attemptId]);
  // Đồng hồ và các vòng ghi chỉ khởi động lại khi trạng thái bài làm/câu đang xem đổi; hàm gọi bên trong luôn là bản mới nhất.
  const attemptStatus = attempt?.status;
  const trackedAttemptId = attempt?.attempt_id;
  const trackedQuestionId = activeQuestion?.attempt_question_id;
  const pumpRef = useLatest(pump);
  const reconcileRef = useLatest(reconcile);
  useEffect(() => {
    if (attemptStatus !== 'IN_PROGRESS') return;
    const timer = window.setInterval(() => void reconcileRef.current(), 5000);
    return () => window.clearInterval(timer);
  }, [attemptStatus, reconcileRef]);
  const flushQuestionTimeRef = useLatest(flushQuestionTime);
  useEffect(() => {
    if (attemptStatus !== 'IN_PROGRESS') return;
    const tick = () => {
      const clock = clockRef.current;
      if (!clock || attemptRef.current?.frozen) return;
      const remaining = Math.max(0, Math.ceil((clock.deadline - (clock.server + performance.now() - clock.monotonic)) / 1000));
      setSeconds(remaining);
      if (!remaining) { frozenRef.current = true; void reconcileRef.current(); }
    };
    const resync = () => { if (document.visibilityState === 'visible' && navigator.onLine) { void reconcileRef.current(); for (const [id, item] of queueRef.current) if (item.error && !revisionConflict(item.error)) { item.error = undefined; item.retries = 0; pumpRef.current(id); } } };
    const timer = window.setInterval(tick, 1000);
    window.addEventListener('focus', resync); window.addEventListener('online', resync);
    document.addEventListener('visibilitychange', resync);
    return () => { window.clearInterval(timer); window.removeEventListener('focus', resync); window.removeEventListener('online', resync); document.removeEventListener('visibilitychange', resync); };
  }, [attemptStatus, pumpRef, reconcileRef]);
  useEffect(() => {
    if (serverFrozen || !trackedAttemptId || attemptStatus !== 'IN_PROGRESS' || !trackedQuestionId) return;
    const tracker = {
      attemptId: trackedAttemptId,
      questionId: trackedQuestionId,
      startedAt: performance.now(),
      reportedSeconds: 0,
      pending: Promise.resolve() as Promise<unknown>,
    };
    timingRef.current = tracker;
    const flushLatest = flushQuestionTimeRef; // cố ý gọi bản mới nhất khi dọn effect
    const timer = window.setInterval(() => void flushLatest.current(), 10_000);
    return () => {
      window.clearInterval(timer);
      // Sau khi nộp, thời gian đã được ghi trong submit(); gửi thêm chỉ nhận 409 "Bài thi đã kết thúc".
      if (!submittingRef.current && attemptRef.current?.status === 'IN_PROGRESS') void flushLatest.current();
      if (timingRef.current === tracker) timingRef.current = null;
    };
  }, [trackedAttemptId, attemptStatus, trackedQuestionId, flushQuestionTimeRef, serverFrozen]);
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (attempt?.status === 'IN_PROGRESS') {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    addEventListener('beforeunload', warn);
    return () => removeEventListener('beforeunload', warn);
  }, [attempt?.status]);
  // Nộp xong (tự nộp hay bị thu) thì trả lại màn hình bình thường. F11 của trình duyệt thì trang không thoát hộ được.
  useEffect(() => {
    if (attemptStatus && attemptStatus !== 'IN_PROGRESS' && document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
  }, [attemptStatus]);
  // Giám sát chống gian lận: chính sách do server gửi kèm bài làm.
  const policyKey = JSON.stringify(attempt?.proctoring ?? null);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- so theo nội dung, không theo tham chiếu object
  const policy = useMemo(() => attempt?.proctoring, [policyKey]);
  const proctorQuestion = useMemo(() => (activeQuestion ? { id: activeQuestion.attempt_question_id, words: activeQuestion.content.trim().split(/\s+/).length } : undefined), [activeQuestion]);
  const proctor = useProctor({ attemptId: attempt?.attempt_id, policy, active: attemptStatus === 'IN_PROGRESS' && !serverFrozen, question: proctorQuestion, modalOpen: confirm, onEnded: () => void reconcileRef.current() });
  function dirty() {
    return [...queueRef.current.values()].some((q) => q.option !== q.ackOption || q.flagged !== q.ackFlagged || q.pending || q.error);
  }
  function revisionConflict(message?: string) { return /revision|dữ liệu đã thay đổi/i.test(message ?? ''); }
  function pump(id: string) {
    const q = queueRef.current.get(id);
    const identity = attemptRef.current?.attempt_id;
    if (!q || !identity || q.pending || q.error || frozenRef.current) return;
    if (q.option === q.ackOption && q.flagged === q.ackFlagged) return;
    const option = q.option; const flagged = q.flagged;
    q.pending = api<{ revision: number; saved_at?: string }>(`/attempts/${identity}/answers/${id}`, {
      method: 'PUT', headers: { 'x-exam-client': proctor.clientInstanceId }, body: JSON.stringify({ selected_option_id: option, flagged, revision: q.revision + 1 }),
    }).then((ack) => {
      if (attemptRef.current?.attempt_id !== identity) return;
      q.revision = ack.revision; q.ackOption = option; q.ackFlagged = flagged; q.retries = 0;
      if (ack.saved_at) setSavedAt(ack.saved_at);
      setAttempt((previous) => previous?.attempt_id === identity ? { ...previous, questions: previous.questions.map((item) => item.attempt_question_id === id ? { ...item, revision: ack.revision } : item) } : previous);
    }).catch((error) => {
      if (handleFrozenError(error)) return;
      if (attemptRef.current?.attempt_id === identity) q.error = (error as Error).message;
    }).finally(() => {
      q.pending = undefined;
      if (attemptRef.current?.attempt_id !== identity) return;
      setQueueVersion((value) => value + 1);
      if (q.error && !revisionConflict(q.error) && (q.retries ?? 0) < 3 && navigator.onLine) {
        q.retries = (q.retries ?? 0) + 1;
        const timer = window.setTimeout(() => { retryTimers.current.delete(timer); q.error = undefined; pump(id); }, 500 * 2 ** q.retries);
        retryTimers.current.add(timer);
      }
      if (!q.error && !frozenRef.current) pump(id);
    });
    setQueueVersion((value) => value + 1);
  }
  function save(id: string, option: string | null, flagged?: boolean) {
    if (frozenRef.current || attemptRef.current?.status !== 'IN_PROGRESS' || seconds <= 0) return;
    const q = queueRef.current.get(id);
    if (!q) return;
    q.option = option; q.flagged = flagged ?? q.flagged;
    if (q.error && !revisionConflict(q.error)) q.error = undefined;
    if (option && option !== q.ackOption) proctor.noteAnswer(id);
    setAttempt((previous) => previous && previous.attempt_id === attemptRef.current?.attempt_id ? { ...previous, questions: previous.questions.map((item) => item.attempt_question_id === id ? { ...item, selected_option_id: option, flagged: q.flagged } : item) } : previous);
    pump(id);
    setQueueVersion((value) => value + 1);
  }
  function toggleFlag(id: string) {
    const item = queueRef.current.get(id);
    if (item) save(id, item.option, !item.flagged);
  }
  async function flushAnswers() {
    for (let round = 0; round < 20; round++) {
      for (const id of queueRef.current.keys()) pump(id);
      const pending = [...queueRef.current.values()].flatMap((item) => item.pending ? [item.pending] : []);
      if (pending.length) await Promise.all(pending);
      if ([...queueRef.current.values()].some((item) => item.error)) return false;
      if (!dirty()) return true;
    }
    return false;
  }
  function handleFrozenError(error: unknown) {
    if (!(error instanceof ApiRequestError) || error.code !== 'EXAM_FROZEN') return false;
    frozenRef.current = true;
    if (attemptRef.current) {
      const stopped = { ...attemptRef.current, frozen: true, frozen_at: attemptRef.current.frozen_at ?? new Date(clockRef.current ? clockRef.current.server + performance.now() - clockRef.current.monotonic : Date.now()).toISOString() };
      attemptRef.current = stopped; setAttempt(previous => previous ? { ...previous, frozen: true, frozen_at: stopped.frozen_at } : previous);
    }
    setConfirm(false);
    void reconcileRef.current();
    return true;
  }
  async function reconcile() {
    const identity = attemptRef.current?.attempt_id;
    if (!identity || stateRequest.current) return;
    stateRequest.current = true;
    try {
      const fresh = await api<Pick<Attempt, 'status' | 'frozen' | 'frozen_at' | 'frozen_seconds_total' | 'deadline_at' | 'server_time'>>(`/attempts/${identity}/state`);
      if (attemptRef.current?.attempt_id !== identity) return;
      const previous = attemptRef.current;
      const resumed = previous.frozen && !fresh.frozen && fresh.status === 'IN_PROGRESS';
      syncClock(fresh);
      attemptRef.current = { ...previous, ...fresh };
      setAttempt(current => current?.attempt_id === identity ? { ...current, ...fresh } : current);
      frozenRef.current = !!fresh.frozen || fresh.status !== 'IN_PROGRESS';
      if (fresh.frozen) setConfirm(false);
      if (resumed) {
        const added = (fresh.frozen_seconds_total ?? 0) - (previous.frozen_seconds_total ?? 0);
        setFreezeToast((previous) => ({ id: (previous?.id ?? 0) + 1, text: `Kỳ thi đã tiếp tục · được cộng thêm ${formatDuration(Math.max(0, added))}` }));
        for (const [id, item] of queueRef.current) { if (!revisionConflict(item.error)) item.error = undefined; pumpRef.current(id); }
      }
      if (fresh.status !== 'IN_PROGRESS') { setReceipt({ status: fresh.status }); void loadResult(identity); }
    } catch (error) { setError((error as Error).message); }
    finally { stateRequest.current = false; }
  }
  async function submit() {
    if (!attempt || submittingRef.current || frozenRef.current) return;
    submittingRef.current = true;
    setSubmitting(true);
    try {
      if (!(await flushAnswers())) { setError('Còn thay đổi chưa được máy chủ xác nhận. Hãy kiểm tra kết nối và thử lưu lại.'); return; }
      frozenRef.current = true;
      // Chờ lần ghi thời gian cuối xong trước khi nộp: hai giao dịch Serializable cùng khóa bài làm,
      // chạy song song thì /submit có thể bị hủy vì xung đột (409). Giới hạn 3 giây để mạng chậm không chặn nộp bài.
      await Promise.race([flushQuestionTime(), new Promise((resolve) => window.setTimeout(resolve, 3_000))]);
      let submitted: { status: string; submitted_at?: string };
      try { submitted = await api(`/attempts/${attempt.attempt_id}/submit`, { method: 'POST' }); }
      catch (error) {
        const fresh = await api<Attempt>(`/attempts/${attempt.attempt_id}`);
        if (fresh.status === 'IN_PROGRESS') throw error;
        submitted = { status: fresh.status };
      }
      setReceipt(submitted);
      setAttempt((previous) => previous ? { ...previous, status: submitted.status } : previous);
      if (attemptRef.current) attemptRef.current = { ...attemptRef.current, status: submitted.status };
      setConfirm(false);
      void loadResult(attempt.attempt_id);
    } catch (e) {
      if (handleFrozenError(e)) return;
      setError((e as Error).message);
      frozenRef.current = false;
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }
  if (!attempt) return loadError ? <Notice tone="error">Không tải được bài thi: {loadError} <button className="button secondary small" onClick={() => window.location.reload()}>Thử lại</button></Notice> : <PageLoading compact />;
  const q = attempt.questions[current];
  const answered = attempt.questions.filter((x) => x.selected_option_id).length;
  const flaggedCount = attempt.questions.filter((x) => x.flagged).length;
  const unsavedCount = [...queueRef.current.values()].filter((item) => item.pending || item.error || item.option !== item.ackOption || item.flagged !== item.ackFlagged).length;
  const errorCount = [...queueRef.current.values()].filter((item) => item.error).length;
  const active = attempt.status === 'IN_PROGRESS' && seconds > 0 && !frozenRef.current;
  const review = result?.questions ?? [];
  const graded = review.some((item) => item.is_correct !== undefined);
  // Câu bỏ trống được tách riêng khỏi câu sai để thí sinh phân biệt "làm sai" với "chưa làm".
  const reviewState = (item: (typeof review)[number]) =>
    item.is_correct === undefined ? null : item.is_correct ? 'correct' : item.selected_option_id ? 'incorrect' : 'blank';
  const correctCount = review.filter((item) => reviewState(item) === 'correct').length;
  const incorrectCount = review.filter((item) => reviewState(item) === 'incorrect').length;
  const blankCount = review.filter((item) => reviewState(item) === 'blank').length;
  return (
    <div className="attempt-page">
      <FreezeNotice frozen={serverFrozen} seconds={seconds} toast={freezeToast} />
      <header className="attempt-header">
        <div>
          <p className="breadcrumb">Bài thi trực tuyến</p>
          <h1>{attempt.exam_title ?? (active ? 'Bài thi đang diễn ra' : 'Bài đã nộp')}</h1>
          <p>{attempt.questions.length} câu hỏi</p>
        </div>
        <div className="attempt-statuses">
          {attempt.student_name && <div className="attempt-identity"><UserRound size={20} /><strong>{attempt.student_name}</strong></div>}
          {proctor.enabled && <div className="proctor-badge" title="Hệ thống ghi nhận rời trang, sao chép, phím tắt, thời gian không thao tác, đổi mạng/thiết bị. Không dùng webcam hay micro.">
            <Eye size={18} />
            <span>
              <small>Đang giám sát</small>
              <strong>{proctor.state.maxTabSwitches !== null ? `Rời bài ${proctor.state.leaveCount}/${proctor.state.maxTabSwitches}` : `Rời bài ${proctor.state.leaveCount} lần`}</strong>
            </span>
          </div>}
          {attempt.status === 'IN_PROGRESS' && <div className={seconds < 300 ? 'timer urgent' : 'timer'}>
            <Clock3 size={22} />
            <span>
              <small>Thời gian còn lại</small>
              <strong>{formatTime(seconds)}</strong>
            </span>
          </div>}
          <div className={`save-indicator ${errorCount ? 'error' : ''}`} role="status" aria-live="polite">
            <CheckCircle2 size={20} />
            <span>
              <small>{active ? 'Tự động lưu' : 'Trạng thái'}</small>
              <strong>
                {active
                  ? errorCount
                    ? `${errorCount} câu chưa lưu được`
                    : unsavedCount
                      ? `Đang lưu ${unsavedCount} câu...`
                      : savedAt ? `Đã lưu lúc ${new Date(savedAt).toLocaleTimeString('vi-VN')}` : 'Đã đồng bộ'
                  : serverFrozen ? 'Đang tạm dừng' : 'Đã khóa'}
              </strong>
            </span>
          </div>
        </div>
      </header>
      {proctor.enabled && proctor.state.warning && <div className="proctor-warning" role="alert"><AlertTriangle size={19} /><span>{proctor.state.warning}{proctor.state.maxTabSwitches !== null && ` Đã rời bài ${proctor.state.leaveCount}/${proctor.state.maxTabSwitches} lần${policy?.auto_submit_on_limit ? '; vượt giới hạn bài sẽ bị thu tự động' : ''}.`}</span><button type="button" className="button secondary small" onClick={proctor.dismissWarning}>Đã hiểu</button></div>}
      {attempt.status === 'IN_PROGRESS' && seconds === 0 && <Notice tone="info">Đã hết giờ. Đang xác nhận trạng thái bài thi với máy chủ.</Notice>}
      {errorCount > 0 && <Notice tone="error">Còn đáp án chưa lưu. {([...queueRef.current.values()].some((item) => revisionConflict(item.error))) ? 'Dữ liệu đã thay đổi ở phiên khác; hãy tải lại và đối chiếu trước khi tiếp tục.' : 'Kiểm tra kết nối rồi thử lại.'} <button className="button secondary small" onClick={() => { for (const [id, item] of queueRef.current) if (item.error && !revisionConflict(item.error)) { item.error = undefined; pump(id); } setQueueVersion((value) => value + 1); }}>Lưu lại</button></Notice>}
      {attempt.status !== 'IN_PROGRESS' && (
        <Notice tone="success">
          <strong>{attempt.status === 'AUTO_SUBMITTED' ? 'Bài thi đã được tự động nộp.' : 'Bài làm đã được ghi nhận.'}</strong> Mã bài làm: {attempt.attempt_id}. {(receipt?.submitted_at || result?.submitted_at) && `Nộp lúc ${formatDate((receipt?.submitted_at || result?.submitted_at)!)}.`}
        </Notice>
      )}
      {/* Sau khi nộp chỉ còn trang kết quả; khung làm bài và bảng điều hướng câu hỏi không hiện nữa. */}
      {attempt.status === 'IN_PROGRESS' && <div className={`attempt-layout${policy?.block_copy_paste && proctor.enabled ? ' no-select' : ''}`} hidden={proctor.enabled && proctor.state.fullscreenNeeded} aria-hidden={proctor.enabled && proctor.state.fullscreenNeeded}>
        <section className="question-stage">
          {proctor.enabled && <div className="exam-watermark" aria-hidden="true">{Array.from({ length: 12 }, (_, index) => <span key={index}>{attempt.student_name ?? ''} · {attempt.attempt_id.slice(0, 8)}</span>)}</div>}
          <div className="question-counter">
            Câu {current + 1} / {attempt.questions.length}
            <button
              className={q.flagged ? 'flag-button active' : 'flag-button'}
              disabled={!active}
              onClick={() => toggleFlag(q.attempt_question_id)}
            >
              <Flag size={17} /> {q.flagged ? 'Đã đánh dấu' : 'Xem lại sau'}
            </button>
          </div>
          {/* Ẩn phần phương án bị chép vào thân câu (trùng phương án thật, có thể lệch thứ tự khi xáo trộn) */}
          {q.content_html ? <div role="heading" aria-level={2} className="attempt-rich-stem"><RichContent html={q.content_html} text={q.content} /></div> : <h2>{splitEmbeddedOptions(q.content, q.options).stem}</h2>}
          <div className="answer-options">
            {q.options.map((o, i) => (
              <label
                className={
                  q.selected_option_id === o.id ? 'answer-option selected' : 'answer-option'
                }
                key={o.id}
              >
                <input
                  type="radio"
                  name={q.attempt_question_id}
                  checked={q.selected_option_id === o.id}
                  onChange={() => save(q.attempt_question_id, o.id)}
                  disabled={!active}
                />
                <span className="option-letter">{String.fromCharCode(65 + i)}</span>
                {o.content_html ? <RichContent className="option-rich" html={o.content_html} text={o.content} /> : <span>{o.content}</span>}
                {q.selected_option_id === o.id && <CheckCircle2 size={20} />}
              </label>
            ))}
          </div>
          <footer className="question-controls">
            <button
              className="button secondary"
              disabled={!active || !q.selected_option_id}
              onClick={() => save(q.attempt_question_id, null)}
            >
              Bỏ chọn đáp án
            </button>
            <button
              className="button secondary"
              disabled={current === 0}
              onClick={() => setCurrent((i) => i - 1)}
            >
              <ChevronLeft size={18} /> Câu trước
            </button>
            {current < attempt.questions.length - 1 ? (
              <button className="button primary" onClick={() => setCurrent((i) => i + 1)}>
                Câu tiếp <ChevronRight size={18} />
              </button>
            ) : active ? (
              <button className="button primary" onClick={() => setConfirm(true)}>
                <Send size={18} /> Nộp bài
              </button>
            ) : null}
          </footer>
        </section>
        <aside className="navigator">
          <h2>Danh sách câu hỏi</h2>
          <div className="legend">
            <span>
              <i className="answered" /> Đã trả lời
            </span>
            <span>
              <i className="flagged" /> Xem lại
            </span>
          </div>
          <div className="number-grid">
            {attempt.questions.map((item, i) => (
              <button
                key={item.attempt_question_id}
                className={`${i === current ? 'current ' : ''}${item.selected_option_id ? 'answered ' : ''}${item.flagged ? 'flagged' : ''}`}
                onClick={() => setCurrent(i)}
              >
                {i + 1}
                {item.flagged && <Flag size={10} />}
              </button>
            ))}
          </div>
          <div className="navigator-summary">
            <strong>
              {answered}/{attempt.questions.length}
            </strong>
            <span>câu đã trả lời · {flaggedCount} câu đánh dấu</span>
          </div>
          {active ? (
            <button className="button primary wide" onClick={() => setConfirm(true)}>
              <Send size={17} /> Nộp bài
            </button>
          ) : (
            <button className="button secondary wide" onClick={() => navigate('/student/exams')}>
              <ChevronLeft size={17} /> Về danh sách kỳ thi
            </button>
          )}
        </aside>
      </div>}
      {attempt.status !== 'IN_PROGRESS' && (
        <section className="attempt-result-block">
          {resultError && <Notice tone="error">Bài làm đã được ghi nhận, nhưng chưa tải được kết quả: {resultError} <button className="button secondary small" onClick={() => void loadResult(attempt.attempt_id)}>Thử lại kết quả</button></Notice>}
          {result && !result.published && (
            <div className="result-state" role="status">
              <span className="result-state-icon">
                <Clock3 size={21} />
              </span>
              <div>
                <strong>Đã ghi nhận bài làm</strong>
                <p>Điểm và đáp án sẽ xuất hiện sau khi giảng viên công bố kết quả.</p>
              </div>
            </div>
          )}
          {result?.published && (
            <div className="result-summary">
              <div className="result-score-summary">
                <span>Điểm của bạn</span>
                {result.permissions?.score
                  ? <strong className="published-score">{formatScore(result.score)} điểm</strong>
                  : <p className="result-score-hidden">Kỳ thi này không cho phép xem điểm.</p>}
              </div>
              {graded && (
                <div className="result-tally">
                  <div className="result-tally-bar" aria-hidden="true">
                    {correctCount > 0 && <i className="correct" style={{ flexGrow: correctCount }} />}
                    {incorrectCount > 0 && <i className="incorrect" style={{ flexGrow: incorrectCount }} />}
                    {blankCount > 0 && <i className="blank" style={{ flexGrow: blankCount }} />}
                  </div>
                  <dl>
                    <div className="correct"><dt><Check size={15} /> Đúng</dt><dd>{correctCount}</dd></div>
                    <div className="incorrect"><dt><X size={15} /> Sai</dt><dd>{incorrectCount}</dd></div>
                    <div className="blank"><dt>Chưa trả lời</dt><dd>{blankCount}</dd></div>
                    <div><dt>Tổng số câu</dt><dd>{review.length}</dd></div>
                  </dl>
                </div>
              )}
            </div>
          )}
          {review.length > 0 && (
            <div className="result-review-section">
              <header className="result-review-head">
                <h2>Chi tiết bài làm</h2>
                {graded && (
                  <div className="result-filters" role="group" aria-label="Lọc câu hỏi">
                    {([
                      ['all', 'Tất cả', review.length],
                      ['correct', 'Đúng', correctCount],
                      ['incorrect', 'Sai', incorrectCount],
                      ['blank', 'Chưa trả lời', blankCount],
                    ] as const).map(([key, label, count]) => (
                      <button key={key} type="button" aria-pressed={reviewFilter === key} disabled={key !== 'all' && count === 0} onClick={() => setReviewFilter(key)}>
                        {label} <span>{count}</span>
                      </button>
                    ))}
                  </div>
                )}
              </header>
              <div className="review-list">
                {review.map((question, index) => {
                  const state = reviewState(question);
                  if (reviewFilter !== 'all' && state !== reviewFilter) return null;
                  const source = attempt.questions.find((item) => item.attempt_question_id === question.attempt_question_id);
                  return (
                    <article key={question.attempt_question_id} className={`review-card ${state ?? ''}`}>
                      <header>
                        <strong>Câu {index + 1}</strong>
                        {state === 'correct' && <span className="review-status correct"><Check size={14} /> Đúng</span>}
                        {state === 'incorrect' && <span className="review-status incorrect"><X size={14} /> Sai</span>}
                        {state === 'blank' && <span className="review-status blank">Chưa trả lời</span>}
                      </header>
                      {source?.content_html ? <RichContent className="review-stem" html={source.content_html} text={source.content} /> : <p className="review-stem">{source ? splitEmbeddedOptions(question.content, source.options).stem : question.content}</p>}
                      {source && (
                        <ul className="review-options">
                          {source.options.map((option, optionIndex) => {
                            const chosen = option.id === question.selected_option_id;
                            const right = option.id === question.correct_option_id;
                            const wrong = chosen && question.correct_option_id !== undefined && !right;
                            return (
                              <li key={option.id} className={right ? 'correct' : wrong ? 'incorrect' : chosen ? 'chosen' : undefined}>
                                <span className="review-letter">{String.fromCharCode(65 + optionIndex)}</span>
                                {option.content_html ? <RichContent className="review-option-text" html={option.content_html} text={option.content} /> : <span className="review-option-text">{option.content}</span>}
                                {(chosen || right) && (
                                  <span className="review-tags">
                                    {chosen && <em>Bạn chọn</em>}
                                    {right && <em><Check size={13} /> Đáp án đúng</em>}
                                  </span>
                                )}
                              </li>
                            );
                          })}
                        </ul>
                      )}
                      {question.explanation && (
                        <p className="explanation">
                          <strong>Lời giải:</strong> {question.explanation}
                        </p>
                      )}
                    </article>
                  );
                })}
              </div>
            </div>
          )}
          <div className="result-actions">
            <button className="button secondary" onClick={() => navigate('/student/exams')}>
              <ChevronLeft size={17} /> Về danh sách kỳ thi
            </button>
          </div>
        </section>
      )}
      {proctor.enabled && attempt.status === 'IN_PROGRESS' && proctor.state.superseded && (
        <div className="proctor-overlay" role="alertdialog" aria-labelledby="proctor-superseded-title">
          <div><AlertTriangle size={30} /><h2 id="proctor-superseded-title">Bài thi đang mở ở tab hoặc thiết bị khác</h2><p>Kỳ thi chỉ cho phép làm trên một tab/thiết bị. Việc mở song song đã được ghi nhận.</p><button type="button" className="button primary" onClick={() => void proctor.claim()}>Tiếp tục làm ở đây</button></div>
        </div>
      )}
      {proctor.enabled && attempt.status === 'IN_PROGRESS' && !proctor.state.superseded && proctor.state.fullscreenNeeded && (
        <div className="proctor-overlay opaque" role="alertdialog" aria-labelledby="proctor-fullscreen-title">
          <div><Maximize size={30} /><h2 id="proctor-fullscreen-title">Kỳ thi yêu cầu chế độ toàn màn hình</h2><p>Đề thi được ẩn cho tới khi bạn bật lại toàn màn hình. Mỗi lần thoát toàn màn hình và thời gian ở ngoài đều được ghi nhận. Đồng hồ làm bài vẫn chạy.</p><button type="button" className="button primary" onClick={() => void proctor.enterFullscreen()}>Bật toàn màn hình</button></div>
        </div>
      )}
      {proctor.enabled && attempt.status === 'IN_PROGRESS' && proctor.state.nudge && !confirm && (
        <Modal title="Bạn còn đang làm bài?" onClose={proctor.dismissNudge}>
          <p>Đã lâu không có thao tác trên bài thi. Thời gian không thao tác được ghi nhận trong nhật ký giám sát.</p>
          <div className="modal-actions"><button className="button primary" onClick={proctor.dismissNudge}>Tôi vẫn đang làm bài</button></div>
        </Modal>
      )}
      {confirm && !serverFrozen && (
        <Modal title="Xác nhận nộp bài" onClose={() => setConfirm(false)}>
          <div className="submit-summary">
            <CheckCircle2 size={28} />
            <strong>{answered} câu đã trả lời</strong>
            <span>{attempt.questions.length - answered} câu chưa trả lời</span>
            <span>{flaggedCount} câu đánh dấu xem lại</span>
            {unsavedCount > 0 && <span role="alert">{unsavedCount} câu đang chờ máy chủ xác nhận; hệ thống sẽ đợi lưu xong trước khi nộp.</span>}
          </div>
          <p>Sau khi nộp, bạn không thể thay đổi câu trả lời.</p>
          <div className="modal-actions">
            <button className="button secondary" onClick={() => setConfirm(false)}>
              Tiếp tục làm bài
            </button>
            <button className="button primary" disabled={submitting} onClick={submit}>
              {submitting ? 'Đang nộp...' : 'Xác nhận nộp bài'}
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
