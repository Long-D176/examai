import { useEffect, useRef, useState } from 'react';
import { TimerOff, Award, Ban, CalendarClock, CalendarX2, ChevronRight, CirclePause, CirclePlay, ClipboardCheck, Clock3, Hourglass, Repeat, Timer, type LucideIcon } from 'lucide-react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { getExamStartStatus, getStudentExamState, studentExamStateLabel, type StudentExamState } from '../../exam-status';
import { api, ApiRequestError, isUnavailableResource } from '../../api';
import { formatDate, formatTime, scheduleModeLabel, statusLabel } from '../../format';
import type { Attempt, ErrorProp, Exam } from '../../types';
import { Empty, Notice, PageIntro, PageLoading, Panel, Rows, TableSkeleton } from '../../ui';
import { requestExamFullscreen } from './useProctor';

const STUDENT_STATES = ['IN_PROGRESS', 'AVAILABLE', 'SCHEDULED', 'FROZEN', 'PAUSED', 'SUBMITTED', 'RESULT_AVAILABLE', 'CLOSED_UNTAKEN', 'NOT_ELIGIBLE'] as const satisfies readonly StudentExamState[];

/** Biểu tượng riêng cho từng trạng thái; màu do CSS gắn theo data-state. */
const STATE_ICON: Record<StudentExamState, LucideIcon> = {
  FROZEN: TimerOff,
  IN_PROGRESS: Timer,
  AVAILABLE: CirclePlay,
  SCHEDULED: CalendarClock,
  PAUSED: CirclePause,
  SUBMITTED: Hourglass,
  RESULT_AVAILABLE: Award,
  CLOSED_UNTAKEN: CalendarX2,
  NOT_ELIGIBLE: Ban,
};

/** Khoảng thời gian dạng "2 ngày 3 giờ", "45 phút" — đủ để thí sinh ước lượng, không cần đếm từng giây. */
function formatSpan(ms: number) {
  const minutes = Math.max(0, Math.floor(ms / 60_000));
  if (minutes < 1) return 'dưới 1 phút';
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  const rest = minutes % 60;
  if (days) return hours ? `${days} ngày ${hours} giờ` : `${days} ngày`;
  if (hours) return rest ? `${hours} giờ ${rest} phút` : `${hours} giờ`;
  return `${rest} phút`;
}

type Hint = { prefix: string; value: string; caption: string; urgent?: boolean };

function stateHint(exam: Exam, state: StudentExamState, now: number): Hint {
  const attempts = exam.attempts ?? [];
  const active = attempts.find((item) => item.status === 'IN_PROGRESS');
  const latest = attempts[0];
  const closesIn = new Date(exam.closesAt).getTime() - now;
  if (exam.frozenAt) return { prefix: 'Đang tạm dừng', value: 'Đồng hồ đã dừng', caption: 'Bài làm sẽ tiếp tục khi giám thị mở lại.' };
  switch (state) {
    case 'FROZEN': return { prefix: 'Đang tạm dừng', value: 'Chưa thể bắt đầu', caption: 'Hãy chờ kỳ thi tiếp tục.' };
    case 'IN_PROGRESS': {
      const left = active?.deadlineAt ? new Date(active.deadlineAt).getTime() - now : null;
      return left === null
        ? { prefix: 'Bài đang làm dở', value: 'Tiếp tục ngay', caption: 'Thời gian vẫn chạy trên máy chủ.' }
        : { prefix: 'Còn', value: formatSpan(left), caption: 'để hoàn thành bài đang làm.', urgent: left < 10 * 60_000 };
    }
    case 'AVAILABLE':
      return { prefix: 'Còn', value: formatSpan(closesIn), caption: 'trước khi đóng đề.', urgent: closesIn < 60 * 60_000 };
    case 'SCHEDULED':
      return { prefix: 'Mở sau', value: formatSpan(new Date(exam.opensAt).getTime() - now), caption: `Mở lúc ${formatDate(exam.opensAt)}.` };
    case 'PAUSED':
      return { prefix: 'Tạm dừng', value: 'Chưa thể bắt đầu', caption: 'Kỳ thi đang tạm dừng cho vào thi. Hãy quay lại sau.' };
    case 'SUBMITTED':
      return { prefix: 'Đã nộp', value: latest?.submittedAt ? formatDate(latest.submittedAt) : 'Đã ghi nhận', caption: 'Kết quả chưa được công bố.' };
    case 'RESULT_AVAILABLE':
      return { prefix: 'Kết quả', value: 'Đã công bố', caption: 'Mở bài làm để xem điểm và đáp án theo quyền xem.' };
    case 'CLOSED_UNTAKEN':
      return { prefix: 'Đã đóng', value: formatDate(exam.closesAt), caption: 'Bạn chưa làm bài thi này.' };
    case 'NOT_ELIGIBLE':
      return { prefix: 'Không dự thi', value: 'Ngoài danh sách', caption: 'Bạn không có trong danh sách thí sinh đủ điều kiện.' };
  }
}

/** Kỳ thi cần hành động lên trước; trong cùng nhóm, cái sắp hết hạn/sắp mở lên trước. */
function sortExams(items: Exam[], now: number) {
  const rank = (exam: Exam) => STUDENT_STATES.indexOf(getStudentExamState(exam, now) as (typeof STUDENT_STATES)[number]);
  const when = (exam: Exam, state: StudentExamState) => state === 'SCHEDULED' ? Date.parse(exam.opensAt) : state === 'AVAILABLE' ? Date.parse(exam.closesAt) : -Date.parse(exam.closesAt);
  return [...items].sort((a, b) => rank(a) - rank(b) || when(a, getStudentExamState(a, now)) - when(b, getStudentExamState(b, now)));
}

export function StudentExams({ setError }: ErrorProp) {
  const [exams, setExams] = useState<Exam[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [search, setSearch] = useState('');
  const [semesterFilter, setSemesterFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [page, setPage] = useState(1);
  const [busyId, setBusyId] = useState('');
  const [now, setNow] = useState(Date.now());
  const serverClock = useRef<{ at: number; monotonic: number } | null>(null);
  const navigate = useNavigate();
  function refresh() {
    setLoading(true); setLoadError('');
    api<{ items: Exam[]; server_time: string }>('/my/exams')
      .then((d) => { setExams(d.items); serverClock.current = { at: Date.parse(d.server_time), monotonic: performance.now() }; setNow(serverClock.current.at); })
      .catch((e) => setLoadError(e.message))
      .finally(() => setLoading(false));
  }
  useEffect(() => { refresh(); window.addEventListener('focus', refresh); return () => window.removeEventListener('focus', refresh); }, []);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(serverClock.current ? serverClock.current.at + performance.now() - serverClock.current.monotonic : Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, []);
  async function open(exam: Exam) {
    if (busyId) return;
    setBusyId(exam.id);
    try {
      const attempts = exam.attempts ?? [];
      const active = attempts.find((item) => item.status === 'IN_PROGRESS');
      const latest = attempts[0];
      navigate(`/student/attempts/${(active ?? latest)!.id}`);
    } catch (e) {
      setError((e as Error).message);
    } finally { setBusyId(''); }
  }
  const inScope = exams.filter((e) => (e.title + ' ' + (e.subject?.name ?? '')).toLocaleLowerCase('vi').includes(search.toLocaleLowerCase('vi')) && (semesterFilter === 'ALL' || e.semester?.id === semesterFilter));
  const stateCounts = new Map<StudentExamState, number>();
  for (const exam of inScope) { const state = getStudentExamState(exam, now); stateCounts.set(state, (stateCounts.get(state) ?? 0) + 1); }
  const filtered = sortExams(inScope.filter((e) => statusFilter === 'ALL' || getStudentExamState(e, now) === statusFilter), now);
  function pickStatus(value: string) { setStatusFilter(value); setPage(1); }
  return (
    <>
      <PageIntro
        hero
        kicker={loading ? 'Đang cập nhật lịch thi' : (() => {
          const open = exams.filter((item) => ['AVAILABLE', 'IN_PROGRESS'].includes(getStudentExamState(item, now))).length;
          return open ? `${open} kỳ thi đang mở` : 'Không có kỳ thi đang mở';
        })()}
        title="Kỳ thi của tôi"
        description="Kiểm tra lịch thi và tiếp tục bài làm đã bắt đầu."
      />
      <div className="student-filters"><input aria-label="Tìm kỳ thi" placeholder="Tìm kỳ thi hoặc môn học" value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); }} /><select aria-label="Học kỳ" value={semesterFilter} onChange={(event) => { setSemesterFilter(event.target.value); setPage(1); }}><option value="ALL">Tất cả học kỳ</option>{[...new Map(exams.filter((item) => item.semester).map((item) => [item.semester!.id, item.semester!])).values()].map((semester) => <option key={semester.id} value={semester.id}>{semester.name}</option>)}</select><select aria-label="Trạng thái" value={statusFilter} onChange={(event) => pickStatus(event.target.value)}><option value="ALL">Tất cả trạng thái</option>{(['SCHEDULED', 'AVAILABLE', 'IN_PROGRESS', 'SUBMITTED', 'RESULT_AVAILABLE', 'CLOSED_UNTAKEN', 'NOT_ELIGIBLE', 'FROZEN', 'PAUSED'] as const).map((state) => <option key={state} value={state}>{studentExamStateLabel(state)}</option>)}</select><button className="button secondary" onClick={refresh}>Tải lại</button></div>
      {!loading && !loadError && inScope.length > 0 && (
        <div className="exam-state-summary" role="group" aria-label="Lọc nhanh kỳ thi">
          <button type="button" aria-pressed={statusFilter === 'ALL'} onClick={() => pickStatus('ALL')}>Tất cả <b>{inScope.length}</b></button>
          {STUDENT_STATES.filter((state) => stateCounts.has(state)).map((state) => (
            <button type="button" key={state} data-state={state} aria-pressed={statusFilter === state} onClick={() => pickStatus(statusFilter === state ? 'ALL' : state)}>
              <i aria-hidden="true" />{studentExamStateLabel(state)} <b>{stateCounts.get(state)}</b>
            </button>
          ))}
        </div>
      )}
      {loading ? (
        <TableSkeleton />
      ) : loadError ? <Notice tone="error">Không tải được kỳ thi: {loadError} <button className="button secondary small" onClick={refresh}>Thử lại</button></Notice> : filtered.length ? (
        <div className="student-exam-grid">
          {filtered.slice((page - 1) * 8, page * 8).map((e) => (
            <StudentExamCard key={e.id} exam={e} now={now} busy={busyId === e.id} onOpenAttempt={() => void open(e)} onOpenInfo={() => navigate(`/student/exams/${e.id}`)} />
          ))}
        </div>
      ) : (
        <Empty
          icon={ClipboardCheck}
          title={exams.length ? 'Không tìm thấy kỳ thi phù hợp' : 'Chưa có kỳ thi được giao'}
          text={exams.length ? 'Hãy đổi từ khóa hoặc bộ lọc.' : 'Kỳ thi sẽ xuất hiện khi giảng viên công bố.'}
        />
      )}
      {filtered.length > 8 && <div className="student-pagination"><button className="button secondary" disabled={page === 1} onClick={() => setPage(page - 1)}>Trang trước</button><span>Trang {page}/{Math.ceil(filtered.length / 8)}</span><button className="button secondary" disabled={page * 8 >= filtered.length} onClick={() => setPage(page + 1)}>Trang sau</button></div>}
    </>
  );
}

function StudentExamCard({ exam: e, now, busy, onOpenAttempt, onOpenInfo }: { exam: Exam; now: number; busy: boolean; onOpenAttempt: () => void; onOpenInfo: () => void }) {
  const attempts = e.attempts ?? [];
  const active = attempts.find((item) => item.status === 'IN_PROGRESS');
  const latest = attempts[0];
  const state = getStudentExamState(e, now);
  const startAvailability = getExamStartStatus(e, now);
  const maxAttempts = e.maxAttempts ?? 1;
  const canStartNext = Boolean(latest && !active && attempts.length < maxAttempts && startAvailability === 'PUBLISHED');
  const Icon = STATE_ICON[state];
  const hint = stateHint(e, state, now);
  const opensAttempt = Boolean(active || (latest && (state === 'SUBMITTED' || state === 'RESULT_AVAILABLE')));
  const leading = !active?.onOtherDevice && (state === 'IN_PROGRESS' || state === 'AVAILABLE');
  return (
    <article className="student-exam-card" data-state={state}>
      <div className="student-exam-main">
        <div className="student-exam-heading">
          <div className="student-exam-icon"><Icon size={26} aria-hidden="true" /></div>
          <div>
            <h2>{e.title}</h2>
            <p>{e.subject?.name ?? 'Chưa có tên học phần'}</p>
            <div className="student-exam-tags">
              {e.semester && <span>{e.semester.name}</span>}
              <span>{e.type === 'CENTRALIZED' ? 'Kỳ thi tập trung' : 'Theo lớp học phần'}</span>
              <span>{e.mode === 'ASYNCHRONOUS' ? 'Thi linh hoạt' : 'Thi đồng loạt'}</span>
            </div>
          </div>
        </div>
        <dl className="student-exam-facts">
          <div><CalendarClock size={18} aria-hidden="true" /><span><dt>Mở đề</dt><dd>{formatDate(e.opensAt)}</dd></span></div>
          <div><CalendarX2 size={18} aria-hidden="true" /><span><dt>Đóng đề</dt><dd>{formatDate(e.closesAt)}</dd></span></div>
          <div><Clock3 size={18} aria-hidden="true" /><span><dt>Thời lượng</dt><dd>{Math.round((e.durationSeconds ?? 0) / 60)} phút</dd></span></div>
          <div><Repeat size={18} aria-hidden="true" /><span><dt>Lượt làm bài</dt><dd>{attempts.length}/{maxAttempts} đã dùng</dd></span></div>
        </dl>
      </div>
      <div className="student-exam-action">
        <strong className="exam-state-pill">{state === 'IN_PROGRESS' && <span className="live-dot" aria-hidden="true" />}{studentExamStateLabel(state)}</strong>
        <div className={hint.urgent ? 'exam-card-hint urgent' : 'exam-card-hint'}>
          <small>{hint.prefix}</small>
          <b>{hint.value}</b>
          <span>{hint.caption}</span>
        </div>
        <button className={`button wide ${leading ? 'primary exam-card-cta' : 'secondary'}`} disabled={busy} onClick={opensAttempt ? onOpenAttempt : onOpenInfo}>
          {active?.onOtherDevice ? 'Xem thông tin thiết bị' : state === 'RESULT_AVAILABLE' ? 'Xem kết quả' : state === 'SUBMITTED' ? 'Xem bài làm' : state === 'IN_PROGRESS' ? 'Tiếp tục làm bài' : 'Xem thông tin'}
          <ChevronRight size={18} aria-hidden="true" />
        </button>
        {canStartNext && <button className="button wide secondary exam-card-next" disabled={busy} onClick={onOpenInfo} title="Xem thông tin kỳ thi rồi bắt đầu lượt tiếp theo">Làm lượt tiếp theo<ChevronRight size={18} aria-hidden="true" /></button>}
      </div>
    </article>
  );
}

/** Quy chế giám sát hiển thị trước khi thi: thí sinh biết rõ những gì được ghi nhận. */
function ProctoringRules({ exam }: { exam: Exam }) {
  return <div className="preflight-proctoring">
    <Notice tone="info"><strong>Kỳ thi có giám sát chống gian lận.</strong> Hệ thống chỉ ghi nhận hành vi trên trang bài thi; không dùng webcam, micro hay chia sẻ màn hình.</Notice>
    <ul className="preflight-rules">
      <li>Chuyển tab, thu nhỏ hoặc rời khỏi cửa sổ bài thi{exam.maxTabSwitches ? ` — tối đa ${exam.maxTabSwitches} lần${exam.autoSubmitOnLimit ? ', vượt quá bài sẽ bị thu tự động' : ''}` : ''}.</li>
      <li>Sao chép, dán, chuột phải, in, lưu trang, phím chụp màn hình và phím mở công cụ nhà phát triển{exam.blockCopyPaste ? ' (sao chép/dán bị chặn)' : ''}.</li>
      <li>Thời gian không thao tác chuột/bàn phím quá lâu khi đang xem đề.</li>
      <li>Đổi mạng và mở bài thi ở nhiều tab.</li>
      {exam.requireFullscreen && <li>Bắt buộc làm bài ở chế độ toàn màn hình: bài thi tự vào toàn màn hình khi bắt đầu; thoát ra thì đề bị che cho tới khi bật lại, và thời gian ở ngoài được ghi nhận.</li>}
    </ul>
    <p className="muted">Các tín hiệu chỉ để giảng viên xem xét; hệ thống không tự kết luận vi phạm.</p>
  </div>;
}

export function StudentPreflight({ setError }: ErrorProp) {
  const { examId = '' } = useParams();
  const navigate = useNavigate();
  const [exam, setExam] = useState<Exam | null>(null);
  const [loading, setLoading] = useState(true);
  const [unavailable, setUnavailable] = useState(false);
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [reloadKey, setReloadKey] = useState(0);
  useEffect(() => {
    let live = true;
    api<Exam>(`/my/exams/${examId}`)
      .then((data) => { if (live) { setExam(data); setUnavailable(false); } })
      .catch((cause) => { if (live) { setExam(null); setUnavailable(isUnavailableResource(cause)); } })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [examId, reloadKey]);
  const opensAtMs = exam ? new Date(exam.opensAt).getTime() : 0;
  const waitingToOpen = Boolean(exam && getStudentExamState(exam) === 'SCHEDULED');
  // Đếm ngược tới giờ mở; khi tới giờ thì tải lại một lần để nút Bắt đầu tự xuất hiện.
  useEffect(() => {
    if (!waitingToOpen) return;
    const timer = window.setInterval(() => {
      const current = Date.now();
      setNow(current);
      if (current >= opensAtMs) setReloadKey((key) => key + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [waitingToOpen, opensAtMs]);
  async function start() {
    if (!exam || (!checked && !exam.attempts?.length) || busy) return;
    setBusy(true);
    // Vào toàn màn hình ngay trong lần bấm (trình duyệt chỉ cho phép khi có thao tác người dùng); phòng thi vẫn chặn nếu bị từ chối.
    if (exam.requireFullscreen && exam.proctoringLevel !== 'OFF') void requestExamFullscreen();
    // Phòng thi ghi nhận sự đồng ý quy chế giám sát vào nhật ký bài làm.
    try { if (checked && exam.proctoringLevel !== 'OFF') sessionStorage.setItem('examai-consent-pending', '1'); } catch { /* chế độ riêng tư */ }
    try {
      const attempt = await api<Attempt>(`/exams/${exam.id}/attempts`, { method: 'POST' });
      navigate(`/student/attempts/${attempt.attempt_id}`);
    } catch (cause) {
      if (cause instanceof ApiRequestError && cause.code === 'ATTEMPT_ON_OTHER_DEVICE') {
        const id = (cause.details as { attempt_id?: string } | undefined)?.attempt_id;
        if (id) { navigate(`/student/attempts/${id}`); return; }
      }
      try {
        const listed = await api<{ items: Exam[] }>('/my/exams');
        const active = listed.items.find((item) => item.id === exam.id)?.attempts?.find((item) => item.status === 'IN_PROGRESS');
        if (active) { navigate(`/student/attempts/${active.id}`); return; }
      } catch { /* Keep the original error visible. */ }
      setError((cause as Error).message);
    } finally { setBusy(false); }
  }
  if (loading || (exam && exam.id !== examId)) return <PageLoading compact />;
  if (unavailable) return <><Empty icon={CalendarX2} title="Không tìm thấy kỳ thi hoặc bạn không có quyền xem" /><Link className="button secondary" to="/student/exams">Quay về danh sách kỳ thi</Link></>;
  if (!exam) return <Notice tone="error">Không tải được thông tin kỳ thi. Kiểm tra kết nối và thử lại. <button className="button secondary small" onClick={() => { setLoading(true); setReloadKey((key) => key + 1); }}>Thử lại</button></Notice>;
  const studentState = getStudentExamState(exam);
  const activeAttempt = exam.attempts?.find((attempt) => attempt.status === 'IN_PROGRESS');
  const latestAttempt = exam.attempts?.[0];
  const canStartNext = Boolean(latestAttempt && !activeAttempt && (exam.attempts?.length ?? 0) < (exam.maxAttempts ?? 1) && getExamStartStatus(exam) === 'PUBLISHED' && exam.candidates?.some((candidate) => candidate.status === 'ELIGIBLE'));
  return <div className="student-preflight">
    <PageIntro title={exam.title} description="Thông tin kỳ thi và hướng dẫn trước khi bắt đầu" />
    <Panel title="Thông tin kỳ thi"><div className="preflight-facts">
      <p><strong>Học phần</strong><span>{exam.subject?.name ?? '—'}</span></p>
      <p><strong>Học kỳ</strong><span>{exam.semester?.name ?? '—'}</span></p>
      <p><strong>Loại kỳ thi</strong><span>{exam.type === 'CENTRALIZED' ? 'Tập trung' : 'Theo lớp học phần'}</span></p>
      <p><strong>Lịch thi</strong><span>{scheduleModeLabel(exam.mode)}</span></p>
      <p><strong>Mở</strong><span>{formatDate(exam.opensAt)} (GMT+7)</span></p>
      <p><strong>Đóng</strong><span>{formatDate(exam.closesAt)} (GMT+7)</span></p>
      <p><strong>Thời lượng</strong><span>{Math.round((exam.durationSeconds ?? 0) / 60)} phút</span></p>
    </div></Panel>
    {(studentState === 'AVAILABLE' || canStartNext) && <Notice tone="info">Khi bắt đầu, bài làm sẽ gắn với thiết bị và trình duyệt này đến khi kết thúc. Bạn không thể đổi máy. Không dùng cửa sổ ẩn danh hoặc xóa dữ liệu trình duyệt khi đang thi. Khi mất mạng hoặc máy gặp sự cố, hãy mở lại bằng chính trình duyệt này. Đồng hồ vẫn chạy trong lúc gián đoạn.</Notice>}
    {studentState === 'AVAILABLE' ? <><Panel title="Hướng dẫn làm bài"><Notice tone="info">Xem trang này chưa bắt đầu tính giờ. Máy chủ xác định hạn bài làm khi bạn bắt đầu.</Notice><p>Đáp án chỉ được ghi nhận khi máy chủ xác nhận lưu. Giữ kết nối Internet ổn định. Sau khi nộp, bạn không thể sửa bài.</p>{exam.proctoringLevel !== 'OFF' && <ProctoringRules exam={exam} />}</Panel><Panel title="Sẵn sàng làm bài"><label className="preflight-check"><input type="checkbox" checked={checked} onChange={(event) => setChecked(event.target.checked)} /> Tôi đã đọc hướng dẫn và hiểu quy định làm bài.</label><button className="button primary" disabled={!checked || busy} onClick={() => void start()}>{busy ? 'Đang xác nhận...' : 'Bắt đầu làm bài'}</button></Panel></> : <Panel title={studentState === 'RESULT_AVAILABLE' ? 'Đã có kết quả' : studentState === 'SUBMITTED' ? 'Đã nộp' : studentState === 'IN_PROGRESS' ? 'Đang làm bài' : studentState === 'SCHEDULED' ? 'Chưa mở' : studentState === 'NOT_ELIGIBLE' ? 'Không có quyền dự thi' : studentState === 'PAUSED' ? 'Tạm dừng cho vào thi' : 'Kỳ thi đã đóng'}><p>{studentState === 'RESULT_AVAILABLE' || studentState === 'SUBMITTED' ? `Bạn đã nộp bài${latestAttempt?.submittedAt ? ` lúc ${formatDate(latestAttempt.submittedAt)}` : ''}. ${studentState === 'SUBMITTED' ? 'Kết quả chưa được công bố.' : 'Kết quả đã được công bố theo quyền xem.'}` : studentState === 'CLOSED_UNTAKEN' ? 'Thời hạn bắt đầu đã qua; bạn chưa làm bài thi này.' : studentState === 'SCHEDULED' ? `Kỳ thi mở lúc ${formatDate(exam.opensAt)} · còn ${formatTime(Math.max(0, Math.ceil((opensAtMs - now) / 1000)))}. Trang sẽ tự cho phép bắt đầu khi đến giờ.` : studentState === 'NOT_ELIGIBLE' ? 'Bạn không nằm trong danh sách thí sinh đủ điều kiện.' : studentState === 'PAUSED' ? 'Kỳ thi đang tạm dừng cho vào thi. Hãy quay lại sau.' : 'Bạn có bài đang làm.'}</p>{((activeAttempt || latestAttempt) || canStartNext) && <div className="form-actions student-preflight-actions">{(activeAttempt || latestAttempt) && <button className="button primary" onClick={() => { if (!activeAttempt?.onOtherDevice && studentState === 'IN_PROGRESS' && exam.requireFullscreen && exam.proctoringLevel !== 'OFF') void requestExamFullscreen(); navigate(`/student/attempts/${(activeAttempt ?? latestAttempt)!.id}`); }}>{activeAttempt?.onOtherDevice ? 'Xem thông tin thiết bị' : studentState === 'RESULT_AVAILABLE' ? 'Xem kết quả' : studentState === 'IN_PROGRESS' ? 'Tiếp tục làm bài' : 'Xem bài làm'}</button>}{canStartNext && <button className="button secondary" disabled={busy} onClick={() => void start()}>{busy ? 'Đang bắt đầu...' : 'Bắt đầu lượt tiếp theo'}</button>}</div>}</Panel>}
    <button className="button secondary" onClick={() => navigate('/student/exams')}>Về danh sách</button>
  </div>;
}

export function StudentHistory(_props: ErrorProp) {
  const [exams, setExams] = useState<Exam[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setLocalError] = useState('');
  const [page, setPage] = useState(1);
  const navigate = useNavigate();
  useEffect(() => {
    api<{ items: Exam[] }>('/my/exams')
      .then((d) => setExams(d.items))
      .catch((e) => setLocalError(e.message))
      .finally(() => setLoading(false));
  }, []);
  const done = exams
    .flatMap((exam) => (exam.attempts ?? []).filter((attempt) => attempt.status !== 'IN_PROGRESS').map((attempt) => ({ exam, attempt })));
  return (
    <>
      <PageIntro title="Lịch sử làm bài" description="Xem lại các bài thi đã nộp." />
      {loading ? <TableSkeleton /> : error ? <Notice tone="error">Không tải được lịch sử: {error} <button className="button secondary small" onClick={() => window.location.reload()}>Thử lại</button></Notice> : <Panel title={`${done.length} lượt đã kết thúc`}>
        <Rows
          headings={['Kỳ thi', 'Môn học', 'Trạng thái', 'Thao tác']}
          rows={done.slice((page - 1) * 10, page * 10).map(({ exam, attempt }) => [
            exam.title,
            exam.subject?.name ?? '-',
            `${statusLabel(attempt.status)} / Lượt ${attempt.attemptNumber ?? 1}`,
            <button
              className="button secondary small"
              onClick={() => navigate(`/student/attempts/${attempt.id}`)}
            >
              Xem lại
            </button>,
          ])}
        />
        {done.length > 10 && <div className="student-pagination"><button className="button secondary" disabled={page === 1} onClick={() => setPage(page - 1)}>Trước</button><span>Trang {page}/{Math.ceil(done.length / 10)}</span><button className="button secondary" disabled={page * 10 >= done.length} onClick={() => setPage(page + 1)}>Sau</button></div>}
      </Panel>}
    </>
  );
}
