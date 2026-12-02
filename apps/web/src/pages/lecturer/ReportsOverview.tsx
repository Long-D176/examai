import { BarChart3 } from 'lucide-react';
import type { Exam } from '../../types';
import { Empty } from '../../ui';
import { ReportExamTable } from './ReportExamTable';

export function ReportsOverview({ exams, admin, href, page, setPage }: {
  exams: Exam[]; admin: boolean; href: (id: string) => string; page: number; setPage: (page: number) => void;
}) {
  const pageSize = 20;
  const pages = Math.max(1, Math.ceil(exams.length / pageSize));
  const current = Math.min(page, pages);
  const visible = admin ? exams.slice((current - 1) * pageSize, current * pageSize) : exams;
  const complete = exams.every((exam) => exam.submittedCount !== undefined && exam.scoredCount !== undefined);
  const submitted = exams.reduce((sum, exam) => sum + (exam.submittedCount ?? 0), 0);
  const candidates = exams.every((exam) => exam._count?.candidates !== undefined)
    ? exams.reduce((sum, exam) => sum + (exam._count?.candidates ?? 0), 0) : '—';
  const scored = exams.reduce((sum, exam) => sum + (exam.scoredCount ?? 0), 0);
  const scoreSum = exams.reduce((sum, exam) => sum + (exam.averageScore ?? 0) * (exam.scoredCount ?? 0), 0);
  const metrics = [
    ['Kỳ thi khớp bộ lọc', exams.length],
    ['Bài đã nộp / Thí sinh trong bộ lọc', `${complete ? submitted : '—'} / ${candidates}`],
    ['Điểm TB bài nộp trong bộ lọc', complete && scored ? (scoreSum / scored).toFixed(2) : '—'],
    ['Kỳ thi đã công bố kết quả trong bộ lọc', exams.filter((exam) => exam.resultsPublishedAt).length],
  ];
  return <>
    <dl className="reports-summary" aria-label="Tổng hợp kỳ thi khớp bộ lọc">
      {metrics.map(([label, value]) => <div className="admin-metric" key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
    </dl>
    {exams.length ? <ReportExamTable exams={visible} admin={admin} href={href} />
      : <Empty icon={BarChart3} title="Không có kỳ thi khớp bộ lọc" text="Xóa bộ lọc hoặc chọn Tất cả trạng thái để xem cả kỳ thi nháp." />}
    {admin && pages > 1 && <nav className="admin-pagination" aria-label="Phân trang báo cáo">
      <span>Trang {current}/{pages} · {exams.length} kỳ thi</span>
      <div>
        <button className="button secondary small" type="button" disabled={current === 1} onClick={() => setPage(current - 1)}>Trang trước</button>
        <button className="button secondary small" type="button" disabled={current === pages} onClick={() => setPage(current + 1)}>Trang sau</button>
      </div>
    </nav>}
  </>;
}
