import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, EyeOff, FileQuestion, RefreshCw } from 'lucide-react';
import { api } from './api';
import { Badge } from './ui';
import './SubjectQuestionBank.css';

const statuses: Record<string, string> = { DRAFT: 'Bản nháp', PENDING: 'Chờ duyệt', APPROVED: 'Đã duyệt', ARCHIVED: 'Đã lưu trữ' };
const difficulties: Record<string, string> = { EASY: 'Dễ', MEDIUM: 'Trung bình', HARD: 'Khó', UNKNOWN: 'Chưa phân loại' };
const statusTone: Record<string, string> = { DRAFT: 'slate', PENDING: 'amber', APPROVED: 'teal', ARCHIVED: 'muted' };
const difficultyTone: Record<string, string> = { EASY: 'teal', MEDIUM: 'blue', HARD: 'rose', UNKNOWN: 'muted' };
type Data = {
  items: { id: string; status: string; difficulty: string; version: number; createdAt: string; updatedAt: string; owner: { displayName: string } }[];
  summary: { total: number; byStatus: Record<string, number>; byDifficulty: Record<string, number> };
  pagination: { page: number; pageSize: number; total: number; totalPages: number };
};

/** Một hàng phân bố: thanh xếp chồng (chỉ trang trí) + chú thích có chữ và số là nguồn thông tin chính. */
function Distribution({ title, labels, tones, counts, total }: { title: string; labels: Record<string, string>; tones: Record<string, string>; counts: Record<string, number>; total: number }) {
  return <div className="sqb-dist">
    <div className="sqb-dist-head"><span>{title}</span></div>
    <div className="sqb-bar" aria-hidden="true">
      {total > 0 && Object.keys(labels).map((key) => counts[key] ? <span key={key} data-tone={tones[key]} style={{ flexGrow: counts[key] }} /> : null)}
    </div>
    <ul className="sqb-legend">
      {Object.entries(labels).map(([key, label]) => <li key={key} data-tone={tones[key]} className={counts[key] ? undefined : 'zero'}>
        <i aria-hidden="true" /><span>{label}</span><strong>{counts[key] ?? 0}</strong>
      </li>)}
    </ul>
  </div>;
}

export function SubjectQuestionBank({ subjectId }: { subjectId: string }) {
  const [status, setStatus] = useState('');
  const [difficulty, setDifficulty] = useState('');
  const [page, setPage] = useState(1);
  const [reload, setReload] = useState(0);
  const [data, setData] = useState<Data | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    setLoading(true); setError('');
    const query = new URLSearchParams({ page: String(page), ...(status ? { status } : {}), ...(difficulty ? { difficulty } : {}) });
    api<Data>(`/admin/subjects/${subjectId}/question-bank?${query}`).then((result) => { if (active) setData(result); }).catch((e) => { if (active) setError(e.message); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [subjectId, status, difficulty, page, reload]);
  const filtered = Boolean(status || difficulty);
  return <section aria-label="Ngân hàng câu hỏi theo môn" className="subject-question-bank sqb" aria-busy={loading}>
    <div className="sqb-top">
      <p className="sqb-privacy"><EyeOff size={15} aria-hidden="true" />Chỉ xem thông tin quản lý và số lượng. Không hiển thị nội dung, phương án, đáp án hoặc lời giải.</p>
      <button type="button" className="button secondary small sqb-refresh" disabled={loading} onClick={() => setReload((value) => value + 1)}><RefreshCw size={15} aria-hidden="true" className={loading ? 'spinning' : undefined} />Làm mới ngân hàng</button>
    </div>
    {error ? <p className="sqb-error" role="alert">{error}</p> : !data ? <p className="sqb-loading" role="status">Đang tải ngân hàng câu hỏi…</p> : <div className="sqb-overview">
      <h4 className="sqb-total" aria-label={`Tổng số câu hỏi: ${data.summary.total}`}><span aria-hidden="true">Tổng số câu hỏi</span><strong aria-hidden="true">{data.summary.total}</strong></h4>
      <div className="sqb-dists">
        <Distribution title="Theo trạng thái" labels={statuses} tones={statusTone} counts={data.summary.byStatus} total={data.summary.total} />
        <Distribution title="Theo độ khó" labels={difficulties} tones={difficultyTone} counts={data.summary.byDifficulty} total={data.summary.total} />
      </div>
    </div>}
    <div className="sqb-filters">
      <label className="field">Trạng thái câu hỏi<select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}><option value="">Tất cả trạng thái</option>{Object.entries(statuses).map(([key, label]) => <option value={key} key={key}>{label}</option>)}</select></label>
      <label className="field">Độ khó câu hỏi<select value={difficulty} onChange={(e) => { setDifficulty(e.target.value); setPage(1); }}><option value="">Tất cả độ khó</option>{Object.entries(difficulties).map(([key, label]) => <option value={key} key={key}>{label}</option>)}</select></label>
      {filtered && <button type="button" className="button ghost small sqb-clear" onClick={() => { setStatus(''); setDifficulty(''); setPage(1); }}>Bỏ lọc</button>}
    </div>
    {!error && data && <div className="sqb-results">
      <div className="sqb-results-head">
        <p role="status"><strong>{data.pagination.total}</strong> câu phù hợp bộ lọc</p>
        {data.pagination.totalPages > 1 && <div className="sqb-pager">
          <button type="button" className="icon-button" aria-label="Trang trước" disabled={loading || data.pagination.page <= 1} onClick={() => setPage(data.pagination.page - 1)}><ChevronLeft size={16} aria-hidden="true" /></button>
          <span>Trang {data.pagination.page}/{data.pagination.totalPages}</span>
          <button type="button" className="icon-button" aria-label="Trang sau" disabled={loading || data.pagination.page >= data.pagination.totalPages} onClick={() => setPage(data.pagination.page + 1)}><ChevronRight size={16} aria-hidden="true" /></button>
        </div>}
      </div>
      {data.items.length ? <div className="admin-table-wrap sqb-table-wrap"><table className="admin-table sqb-table">
        <thead><tr><th>Mã câu hỏi</th><th>Trạng thái</th><th>Độ khó</th><th>Người tạo</th><th>Phiên bản</th><th>Cập nhật</th></tr></thead>
        <tbody>{data.items.map((item) => <tr key={item.id}>
          <td><code title={item.id}>{item.id}</code></td>
          <td><Badge value={item.status} /></td>
          <td><span className="sqb-diff" data-tone={difficultyTone[item.difficulty]}><i aria-hidden="true" />{difficulties[item.difficulty]}</span></td>
          <td>{item.owner.displayName}</td>
          <td className="sqb-num">v{item.version}</td>
          <td className="sqb-num">{new Date(item.updatedAt).toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' })}</td>
        </tr>)}</tbody>
      </table></div> : <div className="sqb-empty"><FileQuestion size={22} aria-hidden="true" /><strong>{filtered ? 'Không có câu hỏi khớp bộ lọc' : 'Môn này chưa có câu hỏi'}</strong><span>{filtered ? 'Thử bỏ bớt điều kiện lọc.' : 'Câu hỏi giảng viên soạn cho môn sẽ hiện ở đây.'}</span></div>}
    </div>}
  </section>;
}
