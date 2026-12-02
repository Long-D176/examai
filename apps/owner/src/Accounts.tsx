import { SubjectPicker, subjectCatalogHref, type SubjectOption } from '../../web/src/SubjectPicker';
import { AccountImport } from './AccountImport';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api, errorText, MANAGED_ROLES, ROLE_LABEL, type Lookups, type ManagedRole, type OwnerUser, type Role } from './api';
import { Modal, TotpField } from './ui';
import { RoleChangeDialog } from './RoleChangeDialog';

type Action = { kind: 'lock' | 'unlock' | 'reset' | 'role'; user: OwnerUser } | null;

export function Accounts() {
  const [items, setItems] = useState<OwnerUser[]>([]);
  const [search, setSearch] = useState('');
  const [role, setRole] = useState<'' | Role>('');
  const [status, setStatus] = useState<'' | 'ACTIVE' | 'LOCKED'>('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [flash, setFlash] = useState('');
  const [importing, setImporting] = useState(false);
  const [creating, setCreating] = useState(false);
  const [action, setAction] = useState<Action>(null);
  const [lookupLoading, setLookupLoading] = useState(true);
  const [lookupError, setLookupError] = useState('');
  const [lookups, setLookups] = useState<Lookups>({ subjects: [], courseSections: [] });

  const load = useCallback(async () => {
    setLoading(true); setError('');
    const query = new URLSearchParams({ search, ...(role ? { role } : {}), ...(status ? { status } : {}) });
    try { setItems((await api<{ items: OwnerUser[] }>(`/users?${query}`)).items); } catch (err) { setError(errorText(err)); } finally { setLoading(false); }
  }, [search, role, status]);
  useEffect(() => { const t = setTimeout(load, 250); return () => clearTimeout(t); }, [load]);
  useEffect(() => { api<Lookups>('/lookups').then(setLookups).catch(err => setLookupError(errorText(err))).finally(() => setLookupLoading(false)); }, []);

  function done(message: string) { setAction(null); setCreating(false); setFlash(message); void load(); }

  return (
    <section className="stack">
      <div className="page-head">
        <div><h1>Tài khoản</h1><p className="muted">Tạo, khóa, đặt lại mật khẩu và đổi vai trò cho Kỹ thuật viên, Giảng viên, Thí sinh.</p></div>
        <div className="row"><button type="button" className="btn" onClick={() => setImporting(true)}>Nhập danh sách</button><button type="button" className="btn primary" onClick={() => setCreating(true)}>Tạo tài khoản</button></div>
      </div>
      {flash && <p className="alert success" role="status">{flash}</p>}
      <div className="filters card">
        <label>Tìm kiếm<input type="search" placeholder="Tên hoặc email" value={search} onChange={(e) => setSearch(e.target.value)} /></label>
        <label>Vai trò<select value={role} onChange={(e) => setRole(e.target.value as Role | '')}>
          <option value="">Tất cả</option>
          {(['TECHNICIAN', 'LECTURER', 'STUDENT', 'OWNER'] as Role[]).map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
        </select></label>
        <label>Trạng thái<select value={status} onChange={(e) => setStatus(e.target.value as '' | 'ACTIVE' | 'LOCKED')}>
          <option value="">Tất cả</option><option value="ACTIVE">Hoạt động</option><option value="LOCKED">Đã khóa</option>
        </select></label>
      </div>
      {error && <p className="alert error" role="alert">{error}</p>}
      <div className="card table-wrap" aria-busy={loading}>
        <table className="accounts-table">
          <thead><tr><th>Tài khoản</th><th>Vai trò</th><th>Trạng thái</th><th className="right">Thao tác</th></tr></thead>
          <tbody>
            {loading && !items.length && <tr><td colSpan={4} className="muted center">Đang tải…</td></tr>}
            {!loading && !items.length && <tr><td colSpan={4} className="muted center">Không có tài khoản phù hợp</td></tr>}
            {items.map((user) => (
              <tr key={user.id}>
                <td><div className="account-identity"><span className="avatar" aria-hidden="true">{user.displayName.trim().split(/\s+/).slice(-2).map(part => part[0]).join('').toLocaleUpperCase('vi')}</span><div><div className="strong">{user.displayName}</div><div className="muted small">{user.email}{user.studentProfile?.studentCode ? ` · ${user.studentProfile.studentCode}` : ''}</div></div></div></td>
                <td><span className={`badge role-${user.role.toLowerCase()}`}>{ROLE_LABEL[user.role]}</span></td>
                <td><span className={user.status === 'ACTIVE' ? 'badge ok' : 'badge off'}>{user.status === 'ACTIVE' ? 'Hoạt động' : 'Đã khóa'}</span>{user.mustChangePassword && <div className="muted small">Chờ đổi mật khẩu</div>}</td>
                <td className="right">
                  {user.role !== 'OWNER' && <div className="actions">
                    <button type="button" className="btn small" onClick={() => setAction({ kind: 'role', user })}>Đổi vai trò</button>
                    <button type="button" className="btn small" onClick={() => setAction({ kind: 'reset', user })}>Đặt lại mật khẩu</button>
                    {user.status === 'ACTIVE'
                      ? <button type="button" className="btn small danger" onClick={() => setAction({ kind: 'lock', user })}>Khóa</button>
                      : <button type="button" className="btn small" onClick={() => setAction({ kind: 'unlock', user })}>Mở khóa</button>}
                  </div>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {importing && <AccountImport subjectsLoading={lookupLoading} subjectsError={lookupError} subjects={lookups.subjects} sections={lookups.courseSections} onClose={() => setImporting(false)} onImported={() => { void load(); }} />}
      {creating && <CreateDialog loading={lookupLoading} catalogError={lookupError} subjects={lookups.subjects} onClose={() => setCreating(false)} onDone={(u) => done(`Đã tạo ${ROLE_LABEL[u.role]} ${u.email}${u.subjectCount ? ` · gán ${u.subjectCount} môn` : ''}. Người dùng phải đổi mật khẩu ở lần đăng nhập đầu.`)} />}
      {action?.kind === 'role' && <RoleChangeDialog user={action.user} lookups={lookups} onClose={() => setAction(null)} onDone={(r) => done(`Đã đổi ${action.user.email} thành ${ROLE_LABEL[r]}. Tài khoản đã bị đăng xuất khỏi mọi thiết bị.`)} />}
      {(action?.kind === 'lock' || action?.kind === 'unlock') && <StatusDialog user={action.user} lock={action.kind === 'lock'} onClose={() => setAction(null)} onDone={done} />}
      {action?.kind === 'reset' && <ResetDialog user={action.user} onClose={() => setAction(null)} onDone={done} />}
    </section>
  );
}

function CreateDialog({ loading, catalogError, subjects, onClose, onDone }: { loading: boolean; catalogError: string; subjects: SubjectOption[]; onClose: () => void; onDone: (user: OwnerUser & { subjectCount?: number }) => void }) {
  const [role, setRole] = useState<ManagedRole>('STUDENT');
  const [subjectIds, setSubjectIds] = useState<string[]>([]);
  const [form, setForm] = useState({ email: '', displayName: '', password: '', studentCode: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (key: keyof typeof form) => (value: string) => setForm((f) => ({ ...f, [key]: value }));
  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true); setError('');
    const body = { ...(role === 'LECTURER' && subjectIds.length ? { subjectIds } : {}), email: form.email, displayName: form.displayName, password: form.password, role,
      ...(role === 'STUDENT' && form.studentCode.trim() ? { studentCode: form.studentCode.trim() } : {}) };
    try { onDone(await api<OwnerUser>('/users', { method: 'POST', body })); } catch (err) { setError(errorText(err)); } finally { setBusy(false); }
  }
  return (
    <Modal title="Tạo tài khoản" onClose={onClose}>
      <form className="form" onSubmit={submit}>
        <fieldset className="segmented"><legend>Vai trò</legend>
          {MANAGED_ROLES.map((r) => <label key={r} className={role === r ? 'seg active' : 'seg'}><input type="radio" name="role" value={r} checked={role === r} onChange={() => { setRole(r); setSubjectIds([]); }} />{ROLE_LABEL[r]}</label>)}
        </fieldset>
        <label>Họ tên<input required minLength={2} maxLength={120} value={form.displayName} onChange={(e) => set('displayName')(e.target.value)} /></label>
        <label>Email<input type="email" maxLength={254} required value={form.email} onChange={(e) => set('email')(e.target.value)} /></label>
        <label>Mật khẩu tạm<input type="text" required minLength={8} autoComplete="off" value={form.password} onChange={(e) => set('password')(e.target.value)} /><span className="hint">Người dùng phải đổi ở lần đăng nhập đầu.</span></label>
        {role === 'LECTURER' && <div className="subject-reveal"><SubjectPicker loading={loading} subjects={subjects} value={subjectIds} onChange={setSubjectIds} disabled={busy} label="Môn phụ trách (không bắt buộc)" hint="Có thể sửa sau ở Phân công môn." emptyCatalogHint={<a href={subjectCatalogHref()} target="_blank" rel="noreferrer">Thêm môn ở trang Môn học của ứng dụng đào tạo.</a>} />{catalogError && <p className="alert error" role="alert">{catalogError}</p>}</div>}
        {role === 'STUDENT' && <>
          <label>Mã sinh viên<input maxLength={50} value={form.studentCode} onChange={(e) => set('studentCode')(e.target.value)} /></label>
        </>}
        {error && <p className="alert error" role="alert">{error}</p>}
        <div className="row end"><button type="button" className="btn ghost" onClick={onClose}>Hủy</button><button className="btn primary" disabled={busy}>{busy ? 'Đang tạo…' : `Tạo ${ROLE_LABEL[role]}`}</button></div>
      </form>
    </Modal>
  );
}

function StatusDialog({ user, lock, onClose, onDone }: { user: OwnerUser; lock: boolean; onClose: () => void; onDone: (m: string) => void }) {
  const needsTotp = lock && user.role === 'TECHNICIAN';
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true); setError('');
    try {
      await api(`/users/${user.id}`, { method: 'PATCH', body: { status: lock ? 'LOCKED' : 'ACTIVE', ...(needsTotp ? { totpCode: code } : {}) } });
      onDone(`${lock ? 'Đã khóa' : 'Đã mở khóa'} ${user.email}.`);
    } catch (err) { setError(errorText(err)); setCode(''); } finally { setBusy(false); }
  }
  return (
    <Modal title={lock ? 'Khóa tài khoản' : 'Mở khóa tài khoản'} onClose={onClose}>
      <form className="form" onSubmit={submit}>
        <p>{lock ? <>Khóa <strong>{user.email}</strong> ({ROLE_LABEL[user.role]}) và đăng xuất khỏi mọi thiết bị?</> : <>Cho phép <strong>{user.email}</strong> đăng nhập lại?</>}</p>
        {needsTotp && <TotpField value={code} onChange={setCode} />}
        {error && <p className="alert error" role="alert">{error}</p>}
        <div className="row end"><button type="button" className="btn ghost" onClick={onClose}>Hủy</button><button className={lock ? 'btn danger' : 'btn primary'} disabled={busy}>{lock ? 'Khóa' : 'Mở khóa'}</button></div>
      </form>
    </Modal>
  );
}

function ResetDialog({ user, onClose, onDone }: { user: OwnerUser; onClose: () => void; onDone: (m: string) => void }) {
  const needsTotp = user.role === 'TECHNICIAN';
  const [newPassword, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true); setError('');
    try {
      await api(`/users/${user.id}/reset-password`, { method: 'POST', body: { newPassword, ...(needsTotp ? { totpCode: code } : {}) } });
      onDone(`Đã đặt lại mật khẩu cho ${user.email}. Người dùng phải đổi mật khẩu ở lần đăng nhập tới.`);
    } catch (err) { setError(errorText(err)); setCode(''); } finally { setBusy(false); }
  }
  return (
    <Modal title="Đặt lại mật khẩu" onClose={onClose}>
      <form className="form" onSubmit={submit}>
        <p>Đặt mật khẩu tạm cho <strong>{user.email}</strong>. Mọi phiên đăng nhập của tài khoản bị thu hồi.</p>
        <label>Mật khẩu tạm<input type="text" required minLength={8} autoComplete="off" value={newPassword} onChange={(e) => setPassword(e.target.value)} /></label>
        {needsTotp && <TotpField value={code} onChange={setCode} />}
        {error && <p className="alert error" role="alert">{error}</p>}
        <div className="row end"><button type="button" className="btn ghost" onClick={onClose}>Hủy</button><button className="btn primary" disabled={busy}>Đặt lại</button></div>
      </form>
    </Modal>
  );
}
