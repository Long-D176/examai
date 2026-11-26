import { useCallback, useEffect, useRef, useState } from 'react';
import { TimerOff, Activity, AlertTriangle, PauseCircle, Radio, RefreshCw } from 'lucide-react';
import { NavLink, useSearchParams } from 'react-router-dom';
import { api } from './api';
import { ExamLifecycleActions, ExamManagementTable, examStatusFilterCodes, type ManagedExam } from './ExamLifecycle';
import { useUrlFilters } from './FilterBar';
import { formatDate as formatDateTime } from './format';
import './exam-management.css';

type Monitoring = { eligible: number; notStarted: number; inProgress: number; submitted: number; overdue: number };
type LiveExam = ManagedExam & {
  opensAt: string;
  closesAt: string;
  durationSeconds: number;
  subject: { code: string; name: string };
  creator: { displayName: string };
  assignments: { class: { id: string; name: string; _count: { members: number } } }[];
  monitoring: Monitoring;
};
type Pagination = { page: number; pageSize: number; total: number; totalPages: number };

const LIVE_REFRESH_MS = 30_000;

/** Trang Kỳ thi của Admin: "Tất cả" (quản lý) và "Đang diễn ra" (giám sát vận hành). */
export function AdminExamManagement() {
  const [query, setQuery] = useSearchParams();
  const view = query.get('view') === 'live' ? 'live' : 'all';
  const setView = (next: 'all' | 'live') =>
    setQuery(() => (next === 'live' ? new URLSearchParams({ view: 'live' }) : new URLSearchParams()), { replace: true });
  return (
    <section>
      <h2>Quản lý tất cả kỳ thi</h2>
      <div className="admin-exam-views admin-tabs" role="tablist" aria-label="Chế độ xem kỳ thi">
        <button role="tab" aria-selected={view === 'all'} className={view === 'all' ? 'active' : ''} onClick={() => setView('all')}>
          Tất cả kỳ thi
        </button>
        <button role="tab" aria-selected={view === 'live'} className={view === 'live' ? 'active' : ''} onClick={() => setView('live')}>
          <Radio size={15} /> Đang diễn ra
        </button>
      </div>
      {view === 'all' ? <AllExams /> : <LiveExamsBoard />}
    </section>
  );
}

function AllExams() {
  const { filters, page } = useUrlFilters({ search: '', status: '' });
  const [items, setItems] = useState<ManagedExam[]>([]);
  const [pagination, setPagination] = useState<Pagination>({ page: 1, pageSize: 10, total: 0, totalPages: 1 });
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const request = useRef(0);
  const load = useCallback(() => {
    const current = ++request.current;
    setError('');
    setLoading(true);
    const params = new URLSearchParams({ page: String(page), pageSize: '10' });
    if (filters.search) params.set('search', filters.search);
    if (filters.status && examStatusFilterCodes[filters.status]) params.set('status', examStatusFilterCodes[filters.status]);
    api<{ items: ManagedExam[]; pagination: Pagination }>(`/admin/exam-management?${params}`)
      .then((result) => {
        if (current !== request.current) return;
        setItems(result.items);
        setPagination(result.pagination);
      })
      .catch((cause) => {
        if (current === request.current) setError((cause as Error).message);
      })
      .finally(() => {
        if (current === request.current) setLoading(false);
      });
  }, [filters, page]);
  useEffect(load, [load]);
  return (
    <>
      <p className="exam-muted">Bấm tên kỳ thi để xem hoặc soạn tiếp. Tích chọn kỳ thi trong bảng để đóng, tạm dừng hoặc xóa.</p>
      <button className="button secondary" disabled={loading} onClick={load}>
        Làm mới danh sách
      </button>
      {loading && <p role="status">Đang tải kỳ thi…</p>}
      {error && <p role="alert">{error}</p>}
      <ExamManagementTable items={items} admin onChanged={load} basePath="/admin/exams" remote={{ total: pagination.total, totalPages: pagination.totalPages }} />
    </>
  );
}

function LiveExamsBoard() {
  const [items, setItems] = useState<LiveExam[]>([]);
  const [generatedAt, setGeneratedAt] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [now, setNow] = useState(() => Date.now());
  const request = useRef(0);
  const load = useCallback(() => {
    const current = ++request.current;
    setError('');
    api<{ items: LiveExam[]; generatedAt: string }>('/admin/live-exams')
      .then((result) => {
        if (current !== request.current) return;
        setItems(result.items);
        setGeneratedAt(result.generatedAt);
        setNow(Date.now());
      })
      .catch((cause) => {
        if (current === request.current) setError((cause as Error).message);
      })
      .finally(() => {
        if (current === request.current) setLoading(false);
      });
  }, []);
  useEffect(() => {
    load();
    // Chỉ làm mới khi tab đang hiển thị để không gọi API nền vô ích.
    const clockTimer = window.setInterval(() => setNow(Date.now()), 1000);
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') load();
    }, LIVE_REFRESH_MS);
    return () => {
      window.clearInterval(timer); window.clearInterval(clockTimer);
      request.current += 1;
    };
  }, [load]);
  if (loading) return <p role="status">Đang tải kỳ thi đang diễn ra…</p>;
  const paused = items.filter((exam) => exam.admissionPaused).length;
  return (
    <>
      <p className="exam-muted">Theo dõi trạng thái vận hành; tự làm mới mỗi 30 giây. Nội dung câu hỏi và đáp án không hiển thị tại đây.</p>
      <div className="live-summary">
        <span>
          <Radio size={18} />
          <strong>{items.length}</strong> kỳ thi trong giờ mở{paused ? ` · ${paused} tạm dừng cho vào thi` : ''}
        </span>
        <small>Cập nhật lúc {generatedAt ? formatDateTime(generatedAt) : '—'}</small>
        <button className="button secondary small" onClick={load}>
          <RefreshCw size={15} /> Làm mới
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
      {items.length ? (
        <div className="live-exam-grid">
          {items.map((exam) => (
            <LiveExamCard key={exam.id} exam={exam} now={now} onChanged={load} />
          ))}
        </div>
      ) : (
        <div className="admin-empty">
          <Radio size={28} aria-hidden="true" />
          <strong>Không có kỳ thi đang diễn ra</strong>
          <span>Các kỳ thi đã công bố sẽ xuất hiện khi đến thời gian mở.</span>
        </div>
      )}
    </>
  );
}

/** "29 ngày 19 giờ" thay cho "42901 phút": đơn vị lớn nhất có nghĩa, tối đa hai đơn vị. */
export function formatRemaining(ms: number) {
  const minutes = Math.max(0, Math.ceil(ms / 60000));
  if (minutes < 60) return `${minutes} phút`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return minutes % 60 ? `${hours} giờ ${minutes % 60} phút` : `${hours} giờ`;
  const days = Math.floor(hours / 24);
  return hours % 24 ? `${days} ngày ${hours % 24} giờ` : `${days} ngày`;
}

const URGENT_MS = 15 * 60_000;
const LIVE_SEGMENTS = [
  { key: 'submitted', label: 'Đã nộp' },
  { key: 'inProgress', label: 'Đang làm' },
  { key: 'notStarted', label: 'Chưa bắt đầu' },
] as const;

/** Thẻ giám sát một kỳ thi đang mở: giờ đóng, tiến độ thí sinh, cảnh báo, thao tác vận hành. */
function LiveExamCard({ exam, now, onChanged }: { exam: LiveExam; now: number; onChanged: () => void }) {
  const { eligible, overdue } = exam.monitoring;
  const remaining = Math.max(0, new Date(exam.closesAt).getTime() - now);
  const titleId = `live-exam-${exam.id}`;
  const classes = exam.assignments.map((item) => item.class.name).join(', ');
  const summary = LIVE_SEGMENTS.map(({ key, label }) => `${label} ${exam.monitoring[key]}`).join(', ');
  return (
    <article className={`live-exam-card${exam.frozenAt ? ' is-frozen' : exam.admissionPaused ? ' is-paused' : ''}`} aria-labelledby={titleId}>
      <header className="live-card-head">
        <div className="live-card-title">
          {exam.frozenAt ? <span className="admin-status is-frozen freeze-text"><TimerOff size={13} aria-hidden="true" /> Đang tạm dừng</span> : exam.admissionPaused ? (
            <span className="admin-status warning"><PauseCircle size={13} aria-hidden="true" /> Tạm dừng cho vào thi</span>
          ) : (
            <span className="admin-status success"><Activity size={13} aria-hidden="true" /> Đang diễn ra</span>
          )}
          <h3 id={titleId}><NavLink to={`/admin/exams/${exam.id}`}>{exam.title}</NavLink></h3>
          <p>{exam.subject.code}{classes ? ` · ${classes}` : ''}</p>
        </div>
        <div className={`live-card-clock${!exam.frozenAt && remaining <= URGENT_MS ? ' is-urgent' : ''}`}>
          <span key={exam.frozenAt ?? 'running'} className="freeze-text">{exam.frozenAt ? 'Đã tạm dừng' : 'Đóng sau'}</span>
          <strong>{exam.frozenAt ? formatRemaining(now - Date.parse(exam.frozenAt)) : formatRemaining(remaining)}</strong>
          <time dateTime={exam.frozenAt ?? exam.closesAt}>{exam.frozenAt ? `từ ${new Date(exam.frozenAt).toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Ho_Chi_Minh" })}` : formatDateTime(exam.closesAt)}</time>
        </div>
      </header>

      <section className="live-progress" aria-label="Tiến độ thí sinh">
        <p className="live-progress-total"><strong>{eligible}</strong> thí sinh dự thi</p>
        <div className="live-progress-bar" role="img" aria-label={summary}>
          {eligible > 0 && LIVE_SEGMENTS.map(({ key }) => exam.monitoring[key] > 0 && <span key={key} data-segment={key} style={{ flexGrow: exam.monitoring[key] }} />)}
        </div>
        <dl className="live-progress-legend">
          {LIVE_SEGMENTS.map(({ key, label }) => (
            <div key={key} data-segment={key}>
              <dt>{label}</dt>
              <dd>{exam.monitoring[key]}</dd>
            </div>
          ))}
        </dl>
      </section>

      {overdue > 0 && (
        <p className="live-card-alert" role="status">
          <AlertTriangle size={16} aria-hidden="true" />
          {overdue} bài đã hết giờ, đang chờ hệ thống tự nộp
        </p>
      )}

      <p className="live-card-meta">
        <span>Mở {formatDateTime(exam.opensAt)}</span>
        <span>Phụ trách: {exam.creator.displayName}</span>
      </p>
      <ExamLifecycleActions exam={exam} admin onChanged={onChanged} showStatus={false} />
    </article>
  );
}

/** Khối "Tình trạng làm bài" trên trang chi tiết kỳ thi đã công bố (chỉ Admin). */
export function ExamMonitoringPanel({ examId }: { examId: string }) {
  const [data, setData] = useState<{ generatedAt: string; monitoring: Monitoring } | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(() => {
    setError('');
    api<{ generatedAt: string; monitoring: Monitoring }>(`/admin/exams/${examId}/monitoring`)
      .then(setData)
      .catch((cause) => setError((cause as Error).message));
  }, [examId]);
  useEffect(load, [load]);
  if (error) return <p role="alert">{error}</p>;
  if (!data) return <p role="status">Đang tải tình trạng làm bài…</p>;
  const { eligible, notStarted, inProgress, submitted, overdue } = data.monitoring;
  return (
    <div>
      <div className="exam-monitoring-facts">
        {([
          ['Đủ điều kiện', eligible],
          ['Chưa bắt đầu', notStarted],
          ['Đang làm', inProgress],
          ['Đã nộp', submitted],
          ['Đang làm quá hạn', overdue],
        ] as const).map(([label, value]) => (
          <div key={label}>
            <span>{label}</span>
            <strong>{value}</strong>
          </div>
        ))}
      </div>
      <p className="exam-muted">
        Cập nhật lúc {formatDateTime(data.generatedAt)}.{' '}
        <button className="button ghost small" onClick={load}>
          Làm mới
        </button>
      </p>
    </div>
  );
}
