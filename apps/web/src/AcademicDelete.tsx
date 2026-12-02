import { SubjectCombobox } from './SubjectCombobox';
import { useEffect, useRef, useState } from 'react';
import { Trash2 } from 'lucide-react';
import { api } from './api';
import './exam-management.css';

type Entry = { id: string; name: string; code?: string };
export function AcademicDelete({ label, path, items, preferredId, onDeleted }: { label: string; path: string; items: Entry[]; preferredId?: string; onDeleted: () => void }) {
  const [open, setOpen] = useState(false);
  return <><button className="button secondary small exam-danger-text" disabled={!items.length} onClick={() => setOpen(true)}><Trash2 size={15} /> Xóa {label}</button>{open && <DeleteDialog label={label} path={path} items={items} preferredId={preferredId} onClose={() => setOpen(false)} onDeleted={onDeleted} />}</>;
}
function DeleteDialog({ label, path, items, preferredId, onClose, onDeleted }: { label: string; path: string; items: Entry[]; preferredId?: string; onClose: () => void; onDeleted: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [id, setId] = useState(preferredId ?? items[0]?.id ?? '');
  const [confirmation, setConfirmation] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const selected = items.find((item) => item.id === id);
  useEffect(() => { const node = ref.current!; node.showModal(); return () => node.close(); }, []);
  async function remove() {
    if (!selected?.code) return;
    setBusy(true); setError('');
    try { await api(`${path}/${id}`, { method: 'DELETE', body: JSON.stringify({ confirmation, reason }) }); onDeleted(); onClose(); }
    catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }
  return <dialog ref={ref} className="exam-action-dialog" aria-labelledby={`delete-${path.replaceAll('/', '-')}`} onCancel={(event) => { event.preventDefault(); if (!busy) onClose(); }}>
    <header><h2 id={`delete-${path.replaceAll('/', '-')}`}>Xóa {label}</h2></header>
    <div className="exam-action-body"><p>Chỉ xóa mục chưa có dữ liệu liên quan. Không xóa dây chuyền bài thi, bài làm hay điểm.</p>
      {path === '/subjects' ? <SubjectCombobox label={`Chọn ${label}`} ariaLabel={`Chọn ${label}`} subjects={items} value={id} disabled={busy} onChange={(id) => { setId(id); setConfirmation(''); setError(''); }} /> : <label>Chọn {label}<select autoFocus value={id} disabled={busy} onChange={(e) => { setId(e.target.value); setConfirmation(''); setError(''); }}>{items.map((item) => <option key={item.id} value={item.id}>{item.code} · {item.name}</option>)}</select></label>}
      <label>Nhập mã để xác nhận: {selected?.code}<input value={confirmation} disabled={busy} onChange={(e) => setConfirmation(e.target.value)} autoComplete="off" /></label>
      <label>Lý do xóa<input value={reason} maxLength={1000} disabled={busy} onChange={(e) => setReason(e.target.value)} /></label>
      {error && <p role="alert">{error}</p>}
    </div><footer><button className="button secondary" disabled={busy} onClick={onClose}>Hủy</button><button className="button exam-danger-button" disabled={busy || !selected?.code || confirmation !== selected.code || reason.trim().length < 3} onClick={() => void remove()}>{busy ? 'Đang xóa…' : 'Xác nhận xóa'}</button></footer>
  </dialog>;
}
