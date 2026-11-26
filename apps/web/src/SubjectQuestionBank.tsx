import { useEffect, useState } from 'react';
import { api } from './api';

const statuses: Record<string, string> = { DRAFT: 'Bản nháp', PENDING: 'Chờ duyệt', APPROVED: 'Đã duyệt', ARCHIVED: 'Đã lưu trữ' };
const difficulties: Record<string, string> = { EASY: 'Dễ', MEDIUM: 'Trung bình', HARD: 'Khó', UNKNOWN: 'Chưa phân loại' };
type Data = {
  items: { id: string; status: string; difficulty: string; version: number; createdAt: string; updatedAt: string; owner: { displayName: string } }[];
  summary: { total: number; byStatus: Record<string, number>; byDifficulty: Record<string, number> };
  pagination: { page: number; pageSize: number; total: number; totalPages: number };
};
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
  return <section aria-label="Ngân hàng câu hỏi theo môn" className="subject-question-bank">
    <p className="admin-form-note">Chỉ xem thông tin quản lý và số lượng. Không hiển thị nội dung, phương án, đáp án hoặc lời giải.</p>
    <div className="button-group"><button className="button secondary small" disabled={loading} onClick={() => setReload((value) => value + 1)}>Làm mới ngân hàng</button></div>
    {loading ? <p role="status">Đang tải ngân hàng câu hỏi…</p> : error ? <p role="alert">{error}</p> : data && <>
      <h4>Tổng số câu hỏi: {data.summary.total}</h4>
      <div className="question-bank-summary">{Object.entries(statuses).map(([key, label]) => <span key={key}>{label}: <strong>{data.summary.byStatus[key]}</strong></span>)}</div>
      <div className="question-bank-summary">{Object.entries(difficulties).map(([key, label]) => <span key={key}>{label}: <strong>{data.summary.byDifficulty[key]}</strong></span>)}</div>
    </>}
    <div className="question-bank-filters"><label>Trạng thái câu hỏi<select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}><option value="">Tất cả trạng thái</option>{Object.entries(statuses).map(([key, label]) => <option value={key} key={key}>{label}</option>)}</select></label><label>Độ khó câu hỏi<select value={difficulty} onChange={(e) => { setDifficulty(e.target.value); setPage(1); }}><option value="">Tất cả độ khó</option>{Object.entries(difficulties).map(([key, label]) => <option value={key} key={key}>{label}</option>)}</select></label></div>
    {!loading && !error && data && <>
      <p className="admin-form-note">{data.pagination.total} câu phù hợp bộ lọc · Trang {data.pagination.page}/{data.pagination.totalPages}</p>
      <div className="admin-table-wrap"><table className="admin-table"><thead><tr><th>Mã câu hỏi</th><th>Trạng thái</th><th>Độ khó</th><th>Người tạo</th><th>Phiên bản</th><th>Cập nhật</th></tr></thead><tbody>{data.items.map((item) => <tr key={item.id}><td><code title={item.id}>{item.id}</code></td><td>{statuses[item.status]}</td><td>{difficulties[item.difficulty]}</td><td>{item.owner.displayName}</td><td>{item.version}</td><td>{new Date(item.updatedAt).toLocaleString('vi-VN')}</td></tr>)}{!data.items.length && <tr><td colSpan={6}>Chưa có câu hỏi phù hợp.</td></tr>}</tbody></table></div>
      <div className="academic-section-actions button-group"><button className="button secondary small" disabled={data.pagination.page <= 1} onClick={() => setPage(data.pagination.page - 1)}>Trang trước</button><button className="button secondary small" disabled={data.pagination.page >= data.pagination.totalPages} onClick={() => setPage(data.pagination.page + 1)}>Trang sau</button></div>
    </>}
  </section>;
}
