import { ReactNode, useEffect, useId, useRef, useState, type InputHTMLAttributes } from 'react';
import { AlertCircle, BarChart3, CheckCircle2, ChevronDown, ClipboardCheck, FileQuestion, Layers3, ShieldCheck, Users, X } from 'lucide-react';
import { NavLink } from 'react-router-dom';
import { getExamDisplayStatus } from './exam-status';
import { splitEmbeddedOptions } from './question-format';
import { RichContent } from './rich-text';
import { formatDate, statusLabel, statusTone } from './format';
import type { Exam, User } from './types';
import { useExitTransition } from './hooks';

export type Stats = {
  optionCounts?: Record<string, Record<string, number>>;
  submitted: number;
  averageScore: number | null;
  minScore: number | null;
  maxScore: number | null;
  scoreDistribution: { label: string; count: number }[];
  snapshotQuality?: { affectedQuestionCount: number; findings: { questionId: string; questionNumber: number; issues: { code: string; severity: 'ERROR' | 'WARNING'; message: string }[] }[] };
  questionStats: {
    questionId: string;
    content: string;
    correctCount: number;
    answeredCount: number;
    correctRate: number | null;
    empiricalDifficulty: number | null;
    sampleCount: number;
    encounteredCount: number;
    performance?: { rate: number | null; answeredRate: number | null; skipRate: number | null; observed: string | null; tentative: boolean };
    analysisStatus: 'INSUFFICIENT_DATA' | 'NEEDS_REVIEW' | 'STABLE';
    averageTimeSeconds: number;
    discriminationIndex: number | null;
  }[];
};

export function Brand({ light = false }: { light?: boolean }) {
  return (
    <div className={light ? 'brand light' : 'brand'}>
      <i className="brand-mark" aria-hidden="true" />
      <b className="brand-word">Exam<span>AI</span></b>
    </div>
  );
}

export function Avatar({
  user,
  small = false,
  large = false,
}: {
  user: User;
  small?: boolean;
  large?: boolean;
}) {
  return (
    <div className={`avatar ${small ? 'small' : ''} ${large ? 'large' : ''}`}>
      {user.displayName
        .split(/\s+/)
        .slice(-2)
        .map((p) => p[0])
        .join('')
        .toUpperCase()}
    </div>
  );
}

export function PageIntro({
  title,
  description,
  action,
  kicker,
  hero = false,
}: {
  title: string;
  description: string;
  action?: ReactNode;
  /** Nhãn nhỏ phía trên tiêu đề, chỉ hiển thị ở biến thể hero. */
  kicker?: ReactNode;
  /** Dải hero của trang tổng quan — mỗi trang dùng tối đa một lần. */
  hero?: boolean;
}) {
  return (
    <section className={hero ? 'page-intro dashboard-hero' : 'page-intro'} data-enter={hero ? '' : undefined}>
      <div className={hero ? 'dashboard-hero-copy' : undefined}>
        {hero && kicker && <p className="dashboard-hero-kicker"><span className="live-dot" aria-hidden="true" /> {kicker}</p>}
        <h2>{title}</h2>
        <p>{description}</p>
      </div>
      {hero && action ? <div className="dashboard-hero-side">{action}</div> : action}
    </section>
  );
}

export function Panel({
  title,
  action,
  children,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="panel">
      <header>
        <h2>{title}</h2>
        {action}
      </header>
      {children}
    </section>
  );
}

export function CollapsibleSection({ title, summary, defaultOpen = false, children }: {
  title: string; summary?: ReactNode; defaultOpen?: boolean; children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const id = useId();
  return <section className="panel collapsible-section">
    <button type="button" id={id + '-heading'} aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
      <span><h2>{title}</h2>{summary && <small>{summary}</small>}</span>
      <ChevronDown className="chevron" size={20} aria-hidden="true" />
    </button>
    <div id={id} role="region" aria-labelledby={id + '-heading'} hidden={!open}>{open && children}</div>
  </section>;
}

export function QuestionStemDetail({ content, contentHtml, options }: { content: string; contentHtml?: string | null; options?: { content: string }[] }) {
  if (contentHtml) return <RichContent className="question-detail-title" html={contentHtml} text={content} />;
  const { stem, embeddedOptions } = splitEmbeddedOptions(content, options);
  return <>
    <h2 className="question-detail-title">{stem}</h2>
    {embeddedOptions.length > 0 && <details className="question-embedded-options">
      <summary>Thân câu có chép kèm {embeddedOptions.length} phương án — đã tách ra để dễ đọc</summary>
      <ol>{embeddedOptions.map((option) => <li key={option.label}><b>{option.label}.</b> {option.text}</li>)}</ol>
      <p>Nội dung lưu trữ không thay đổi. Hãy chỉnh sửa câu hỏi để xóa phần lặp này khỏi thân câu.</p>
    </details>}
  </>;
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
    </label>
  );
}

export function LimitedInput({ maxLength, onChange, ...props }: InputHTMLAttributes<HTMLInputElement> & { maxLength: number }) {
  const [length, setLength] = useState(String(props.defaultValue ?? '').length);
  const count = props.value === undefined ? length : String(props.value).length;
  return <>
    <input {...props} maxLength={maxLength} onChange={(event) => {
      setLength(event.currentTarget.value.length);
      onChange?.(event);
    }} />
    {count >= maxLength * 0.8 && <small className="field-help" aria-hidden="true">{count}/{maxLength} ký tự</small>}
  </>;
}

export function Close({ onClick }: { onClick: () => void }) {
  return (
    <button className="icon-button" onClick={onClick} aria-label="Đóng">
      <X size={19} />
    </button>
  );
}

export function Notice({
  children,
  tone,
  onClose,
}: {
  children: ReactNode;
  tone: 'error' | 'success' | 'info' | 'warning';
  onClose?: () => void;
}) {
  return (
    <div className={`notice ${tone}`} role={tone === 'error' ? 'alert' : 'status'}>
      {tone === 'error' || tone === 'warning' ? (
        <AlertCircle size={19} />
      ) : tone === 'success' ? (
        <CheckCircle2 size={19} />
      ) : (
        <ShieldCheck size={19} />
      )}
      <span>{children}</span>
      {onClose && <Close onClick={onClose} />}
    </div>
  );
}

export function Empty({
  icon: Icon,
  title,
  text,
  action,
}: {
  icon: typeof FileQuestion;
  title: string;
  text?: string;
  action?: ReactNode;
}) {
  return (
    <div className="empty-state">
      <Icon size={30} />
      <h3>{title}</h3>
      {text && <p>{text}</p>}
      {action}
    </div>
  );
}

export function Stats({ items }: { items: [number | string, string, typeof Users][] }) {
  return (
    <div className="stat-grid">
      {items.map(([v, l, Icon]) => (
        <article key={l}>
          <div className="stat-icon">
            <Icon size={21} />
          </div>
          <div>
            <strong>{v}</strong>
            <span>{l}</span>
          </div>
        </article>
      ))}
    </div>
  );
}

export function StatsView({ stats }: { stats: Stats }) {
  return (
    <Stats
      items={[
        [stats.submitted, 'Đã nộp bài', ClipboardCheck],
        [stats.averageScore?.toFixed(2) ?? '-', 'Điểm trung bình', BarChart3],
        [stats.maxScore?.toFixed(2) ?? '-', 'Điểm cao nhất', CheckCircle2],
        [stats.minScore?.toFixed(2) ?? '-', 'Điểm thấp nhất', AlertCircle],
      ]}
    />
  );
}

export function Badge({ value }: { value: string }) {
  const tone = statusTone(value);
  return <span className={`status-badge ${tone}`}>{statusLabel(value)}</span>;
}

export function Rows({ rows, headings }: { rows: ReactNode[][]; headings?: string[] }) {
  if (!rows.length)
    return (
      <Empty
        icon={Layers3}
        title="Chưa có dữ liệu"
        text="Dữ liệu sẽ xuất hiện sau khi có hoạt động."
      />
    );
  return (
    <div className="data-table">
      {headings && (
        <div className="data-row heading">
          {headings.map((h) => (
            <span key={h}>{h}</span>
          ))}
        </div>
      )}
      {rows.map((r, i) => (
        <div className="data-row" key={i}>
          {r.map((c, j) => (
            <span key={j}>{c}</span>
          ))}
        </div>
      ))}
    </div>
  );
}

export function ExamTable({
  exams,
  onPublish,
  basePath = '/lecturer/exams',
}: {
  exams: Exam[];
  onPublish?: (id: string) => void;
  basePath?: string;
}) {
  if (!exams.length)
    return (
      <Empty icon={ClipboardCheck} title="Chưa có kỳ thi" text="Tạo kỳ thi đầu tiên để bắt đầu." />
    );
  return (
    <div className="data-table exam-table">
      <div className="data-row heading">
        <span>Tên kỳ thi</span>
        <span>Thời gian</span>
        <span>Số câu</span>
        <span>Trạng thái</span>
        <span>Thao tác</span>
      </div>
      {exams.map((e) => (
        <div className="data-row" key={e.id}>
          <span>
            <strong>{e.title}</strong>
            <small>
              {e.subject?.name ?? ''} / {e.type === 'CENTRALIZED' ? 'Kỳ thi tập trung' : 'Theo lớp học phần'} / {e.mode === 'ASYNCHRONOUS' ? 'Thi linh hoạt' : 'Thi đồng loạt'}
            </small>
          </span>
          <span>
            {formatDate(e.opensAt)}
            <small>đến {formatDate(e.closesAt)}</small>
          </span>
          <span>{e._count?.selections ?? '-'}</span>
          <span>
            <Badge value={getExamDisplayStatus(e)} />
          </span>
          <span>
            <div className="row-actions">
              <NavLink
                className={`button ${e.status === 'DRAFT' ? 'primary' : 'secondary'} small`}
                to={`${basePath}/${e.id}`}
              >
                {e.status === 'DRAFT' ? 'Tạo đề' : 'Xem chi tiết'}
              </NavLink>
              {onPublish && e.status === 'DRAFT' && (
                <button className="button ghost small" onClick={() => onPublish(e.id)}>
                  Công bố
                </button>
              )}
            </div>
          </span>
        </div>
      ))}
    </div>
  );
}

export function Modal({
  title,
  children,
  onClose,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
}) {
  const titleId = useId();
  const dialogRef = useRef<HTMLElement>(null);
  const { closing, close } = useExitTransition(onClose);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const first = dialogRef.current?.querySelector<HTMLElement>('[autofocus],button,input,select,textarea,[tabindex]:not([tabindex="-1"])');
    first?.focus();
    return () => previous?.focus();
  }, []);
  function trapFocus(event: React.KeyboardEvent<HTMLElement>) {
    if (event.key === 'Escape') { event.preventDefault(); close(); return; }
    if (event.key !== 'Tab' || !dialogRef.current) return;
    const focusable = [...dialogRef.current.querySelectorAll<HTMLElement>('button,input,select,textarea,a[href],[tabindex]:not([tabindex="-1"])')].filter((node) => !node.hasAttribute('disabled'));
    const first = focusable[0]; const last = focusable.at(-1);
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
  }
  return (
    <div className={`modal-backdrop${closing ? ' is-closing' : ''}`} onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <section ref={dialogRef} className="modal" role="dialog" aria-modal="true" aria-labelledby={titleId} onKeyDown={trapFocus}>
        <header>
          <h2 id={titleId}>{title}</h2>
          <Close onClick={close} />
        </header>
        {children}
      </section>
    </div>
  );
}

export function PageLoading({ compact = false }: { compact?: boolean }) {
  return (
    <main className={`page-loading ${compact ? 'compact' : ''}`}>
      <div className="skeleton-block title" />
      <div className="skeleton-block line" />
      <div className="skeleton-block cards" />
    </main>
  );
}

export function DashboardSkeleton() {
  return (
    <div className="dashboard-skeleton">
      <div className="skeleton-block title" />
      <div className="skeleton-block line" />
      <div className="skeleton-row">
        {[1, 2, 3, 4].map((i) => (
          <div className="skeleton-block stat" key={i} />
        ))}
      </div>
      <div className="skeleton-block table" />
    </div>
  );
}

export function TableSkeleton() {
  return (
    <div className="table-skeleton">
      {[1, 2, 3, 4].map((i) => (
        <div className="skeleton-block line" key={i} />
      ))}
    </div>
  );
}
