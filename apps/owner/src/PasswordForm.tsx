import { useState, type FormEvent } from 'react';
import { api, errorText, setCsrf } from './api';

export function PasswordForm({ onDone }: { onDone: () => void }) {
  const [currentPassword, setCurrent] = useState('');
  const [newPassword, setNew] = useState('');
  const [confirmPassword, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (newPassword !== confirmPassword) { setError('Xác nhận mật khẩu mới không khớp'); return; }
    setBusy(true); setError('');
    try {
      await api('/auth/change-password', { method: 'POST', body: { currentPassword, newPassword, confirmPassword } });
      setCsrf('');
      onDone();
    } catch (err) { setError(errorText(err)); } finally { setBusy(false); }
  }
  return (
    <form className="form" onSubmit={submit}>
      <label>Mật khẩu hiện tại<input type="password" autoComplete="current-password" required value={currentPassword} onChange={(e) => setCurrent(e.target.value)} /></label>
      <label>Mật khẩu mới<input type="password" autoComplete="new-password" required minLength={12} value={newPassword} onChange={(e) => setNew(e.target.value)} /></label>
      <label>Nhập lại mật khẩu mới<input type="password" autoComplete="new-password" required minLength={12} value={confirmPassword} onChange={(e) => setConfirm(e.target.value)} /></label>
      {error && <p className="alert error" role="alert">{error}</p>}
      <button className="btn primary" disabled={busy}>{busy ? 'Đang lưu…' : 'Đổi mật khẩu'}</button>
    </form>
  );
}
