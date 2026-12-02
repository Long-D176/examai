import { useEffect, useState } from 'react';
import { EyeOff, RefreshCw } from 'lucide-react';
import { api } from './api';
import './SubjectQuestionBank.css';

const statuses: Record<string, string> = { APPROVED: 'Đã duyệt', PENDING: 'Chờ duyệt', DRAFT: 'Bản nháp', ARCHIVED: 'Đã lưu trữ' };
const difficulties: Record<string, string> = { EASY: 'Dễ', MEDIUM: 'Trung bình', HARD: 'Khó', UNKNOWN: 'Chưa phân loại' };
const statusTone: Record<string, string> = { APPROVED: 'teal', PENDING: 'amber', DRAFT: 'slate', ARCHIVED: 'muted' };
const difficultyTone: Record<string, string> = { EASY: 'teal', MEDIUM: 'blue', HARD: 'rose', UNKNOWN: 'muted' };
type Summary = { total: number; byStatus: Record<string, number>; byDifficulty: Record<string, number> };

const percent = (value: number, total: number) => (total ? Math.round((value / total) * 100) : 0);

/** Biểu đồ vòng chỉ để nhìn nhanh; chú thích bên cạnh (chữ + số + %) mới là nguồn thông tin. */
function Donut({ title, labels, tones, counts, total }: { title: string; labels: Record<string, string>; tones: Record<string, string>; counts: Record<string, number>; total: number }) {
  const radius = 42;
  const circumference = 2 * Math.PI * radius;
  const gap = total > 0 && Object.values(counts).filter(Boolean).length > 1 ? 2 : 0;
  let offset = 0;
  return <figure className="sqb-donut-card">
    <figcaption>{title}</figcaption>
    <div className="sqb-donut-body">
      <svg className="sqb-donut" viewBox="0 0 100 100" aria-hidden="true">
        <circle className="sqb-donut-track" cx="50" cy="50" r={radius} />
        {total > 0 && Object.keys(labels).map((key) => {
          const value = counts[key] ?? 0;
          if (!value) return null;
          const length = (value / total) * circumference;
          const segment = <circle key={key} data-tone={tones[key]} cx="50" cy="50" r={radius}
            strokeDasharray={`${Math.max(length - gap, 0.01)} ${circumference}`} strokeDashoffset={-offset} />;
          offset += length;
          return segment;
        })}
      </svg>
      <ul className="sqb-legend">
        {Object.entries(labels).map(([key, label]) => {
          const value = counts[key] ?? 0;
          return <li key={key} data-tone={tones[key]} className={value ? undefined : 'zero'}>
            <i aria-hidden="true" /><span>{label}</span><strong>{value}</strong><small>{percent(value, total)}%</small>
          </li>;
        })}
      </ul>
    </div>
  </figure>;
}

export function SubjectQuestionBank({ subjectId }: { subjectId: string }) {
  const [reload, setReload] = useState(0);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    setLoading(true); setError('');
    api<{ summary: Summary }>(`/admin/subjects/${subjectId}/question-bank?page=1`).then((result) => { if (active) setSummary(result.summary); }).catch((e) => { if (active) setError(e.message); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [subjectId, reload]);
  const total = summary?.total ?? 0;
  const approved = summary?.byStatus.APPROVED ?? 0;
  const pending = summary?.byStatus.PENDING ?? 0;
  const unclassified = summary?.byDifficulty.UNKNOWN ?? 0;
  return <section aria-label="Ngân hàng câu hỏi theo môn" className="subject-question-bank sqb" aria-busy={loading}>
    <div className="sqb-top">
      <p className="sqb-privacy"><EyeOff size={15} aria-hidden="true" />Chỉ xem số lượng. Không hiển thị nội dung, phương án, đáp án hoặc lời giải.</p>
      <button type="button" className="button secondary small sqb-refresh" disabled={loading} onClick={() => setReload((value) => value + 1)}><RefreshCw size={15} aria-hidden="true" className={loading ? 'spinning' : undefined} />Làm mới</button>
    </div>
    {error ? <p className="sqb-error" role="alert">{error}</p> : !summary ? <p className="sqb-loading" role="status">Đang tải ngân hàng câu hỏi…</p> : <>
      <div className="sqb-metrics">
        <div className="sqb-metric sqb-metric-total"><h4 aria-label={`Tổng số câu hỏi: ${total}`}><span aria-hidden="true">Tổng số câu hỏi</span><strong aria-hidden="true">{total}</strong></h4></div>
        <div className="sqb-metric" data-tone="teal"><span>Sẵn sàng ra đề</span><strong>{approved}</strong><small>{percent(approved, total)}% đã duyệt</small></div>
        <div className="sqb-metric" data-tone="amber"><span>Chờ duyệt</span><strong>{pending}</strong><small>{pending ? 'Giảng viên cần duyệt' : 'Không có câu tồn'}</small></div>
        <div className="sqb-metric" data-tone="muted"><span>Chưa phân loại độ khó</span><strong>{unclassified}</strong><small>{percent(unclassified, total)}% tổng số</small></div>
      </div>
      {total > 0 ? <div className="sqb-charts">
        <Donut title="Theo trạng thái" labels={statuses} tones={statusTone} counts={summary.byStatus} total={total} />
        <Donut title="Theo độ khó" labels={difficulties} tones={difficultyTone} counts={summary.byDifficulty} total={total} />
      </div> : <p className="sqb-empty">Môn này chưa có câu hỏi. Câu hỏi giảng viên soạn cho môn sẽ được thống kê ở đây.</p>}
    </>}
  </section>;
}
