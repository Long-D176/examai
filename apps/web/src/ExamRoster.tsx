import { useEffect, useState } from 'react';
import { api, ApiRequestError } from './api';
import { useLatest } from './hooks';
import { TableExportButton } from './DataTransfer';

type Candidate = { id: string; studentId: string; status: string; student: { displayName: string; email: string } };
type Preview = { add: string[]; revoke: string[]; retainedBecauseAttempted: string[]; previewToken: string };

export function ExamRoster({ examId, opensAt }: { examId: string; opensAt: string }) {
  const [items, setItems] = useState<Candidate[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [reason, setReason] = useState('');
  const [preview, setPreview] = useState<Preview | null>(null);
  const load = async () => {
    setLoading(true);
    try { setItems((await api<{ items: Candidate[] }>(`/exams/${examId}/candidates`)).items); }
    catch (e) { setError((e as Error).message); }
    finally { setLoading(false); }
  };
  const loadRef = useLatest(load);
  useEffect(() => { void loadRef.current(); }, [examId, loadRef]);
  async function reconcile(apply: boolean) {
    setBusy(true); setError('');
    try {
      const result = await api<Preview>(`/exams/${examId}/candidates/reconcile`, {
        method: 'POST', body: JSON.stringify({ preview: !apply, reason, ...(apply ? { previewToken: preview?.previewToken } : {}) }),
      });
      if (apply) { setPreview(null); await load(); }
      else setPreview(result);
    } catch (e) {
      if (e instanceof ApiRequestError && e.code === 'CANCELLED') return;
      setPreview(null); setError((e as Error).message);
    }
    finally { setBusy(false); }
  }
  return <>
    {error && <p role="alert">{error}</p>}
    {loading ? <p role="status">Đang tải danh sách…</p> : <>
      <div className="roster-head"><p>{items.filter((item) => item.status === 'ELIGIBLE').length} thí sinh đủ điều kiện</p>{items.length > 0 && <TableExportButton title="Xuất danh sách thí sinh" fallbackName="thi-sinh" className="button secondary small" path={(format) => `/exams/${examId}/candidates/export?format=${format}`} />}</div>
      {items.length ? <div className="admin-table-wrap"><table className="admin-table"><thead><tr><th>Thí sinh</th><th>Email</th><th>Quyền dự thi</th></tr></thead><tbody>{items.map((item) => <tr key={item.id}><td>{item.student.displayName}</td><td>{item.student.email}</td><td>{item.status === 'ELIGIBLE' ? 'Đủ điều kiện' : 'Đã thu hồi'}</td></tr>)}</tbody></table></div> : <p>Chưa có thí sinh.</p>}
    </>}
    {Date.now() < new Date(opensAt).getTime() ? <div className="form-grid">
      <label>Lý do điều chỉnh<input value={reason} minLength={3} onChange={(e) => { setReason(e.target.value); setPreview(null); }} /></label>
      <button className="button secondary" disabled={busy || reason.trim().length < 3} onClick={() => void reconcile(false)}>Xem chênh lệch đăng ký học</button>
      {preview && <div role="status">
        <p>Thêm {preview.add.length}, thu hồi {preview.revoke.length}, giữ lại vì đã có bài làm {preview.retainedBecauseAttempted.length}.</p>
        <button className="button primary" disabled={busy} onClick={() => void reconcile(true)}>Xác nhận điều chỉnh danh sách</button>
      </div>}
    </div> : <p>Đã đến giờ mở thi. Danh sách thí sinh được khóa.</p>}
  </>;
}
