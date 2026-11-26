import { Link } from 'react-router-dom';
import type { Exam } from '../../types';
import { Badge } from '../../ui';
import { reportTypeLabels } from './report-filters';

export function ReportExamTable({ exams, admin, href }: {
  exams: Exam[]; admin: boolean; href: (id: string) => string;
}) {
  return <div className="admin-surface reports-table-scroll" tabIndex={0} role="region" aria-label="Danh sách kỳ thi khớp bộ lọc">
    <table className="admin-table reports-table">
      <thead><tr>
        <th scope="col">Kỳ thi</th><th scope="col">Môn</th><th scope="col">Học kỳ</th>
        {admin && <th scope="col">Người tạo</th>}
        <th scope="col">Đã nộp/Thí sinh</th><th scope="col">Điểm TB</th><th scope="col">Trạng thái</th>
      </tr></thead>
      <tbody>{exams.map((exam) => <tr key={exam.id}>
        <td><strong>{exam.title}</strong><div><span className="status-badge neutral">{reportTypeLabels[exam.type ?? ''] ?? '—'}</span></div>
          <Link className="reports-row-link" to={href(exam.id)} aria-label={`Xem báo cáo ${exam.title}`}>Xem báo cáo</Link>
        </td>
        <td>{exam.subject?.name ?? '—'}</td><td>{exam.semester?.name ?? '—'}</td>
        {admin && <td>{exam.creator?.displayName ?? '—'}</td>}
        <td>{exam.submittedCount ?? '—'} / {exam._count?.candidates ?? '—'}</td>
        <td>{exam.averageScore == null ? '—' : exam.averageScore.toFixed(2)}</td>
        <td><Badge value={exam.status ?? ''} /></td>
      </tr>)}</tbody>
    </table>
  </div>;
}
