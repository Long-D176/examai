import { FormEvent, Fragment, useEffect, useState } from 'react';
import { Eye, EyeOff, LockKeyhole } from 'lucide-react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import { api } from '../api';
import { roleLabel } from '../format';
import type { Role, User } from '../types';
import { Avatar, Badge, Field, Notice, PageIntro, PageLoading, Panel } from '../ui';

export function ChangePassword({ onChanged, onCancel, role, required = false }: { onChanged: () => void; onCancel: () => void; role: Role; required?: boolean }) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [visible, setVisible] = useState<Record<string, boolean>>({});
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    const currentPassword = String(values.get('currentPassword') ?? '');
    const newPassword = String(values.get('newPassword') ?? '');
    const confirmPassword = String(values.get('confirmPassword') ?? '');
    if (busy) return;
    if (newPassword !== confirmPassword) { setError('Xác nhận mật khẩu mới không khớp'); (form.elements.namedItem('confirmPassword') as HTMLElement | null)?.focus(); return; }
    if (newPassword === currentPassword) { setError('Mật khẩu mới phải khác mật khẩu hiện tại'); (form.elements.namedItem('newPassword') as HTMLElement | null)?.focus(); return; }
    setBusy(true);
    setError('');
    try {
      await api('/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword, newPassword, confirmPassword }),
      });
      form.reset();
      onChanged();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Không thể đổi mật khẩu');
    } finally {
      setBusy(false);
    }
  }
  return <Panel title="Đổi mật khẩu">
      <p>Để bảo vệ tài khoản, vui lòng đặt mật khẩu mới.</p>
      {error && <Notice tone="error" onClose={() => setError('')}>{error}</Notice>}
      <form className="change-password-form" onSubmit={submit}>
        {([['currentPassword', 'Mật khẩu hiện tại'], ['newPassword', 'Mật khẩu mới'], ['confirmPassword', 'Xác nhận mật khẩu mới']] as const).map(([name, label]) => <Field key={name} label={label}><div className="password-input"><input name={name} type={visible[name] ? 'text' : 'password'} autoComplete={name === 'currentPassword' ? 'current-password' : 'new-password'} minLength={name === 'currentPassword' ? undefined : 8} required /><button type="button" aria-label={`${visible[name] ? 'Ẩn' : 'Hiện'} ${label.toLowerCase()}`} onClick={() => setVisible((value) => ({ ...value, [name]: !value[name] }))}>{visible[name] ? <EyeOff size={18} /> : <Eye size={18} />}</button></div></Field>)}
        <Notice tone="info">Sau khi đổi thành công, tất cả phiên đăng nhập sẽ kết thúc. Bạn cần đăng nhập lại.</Notice>
        {role === 'STUDENT' && <p>Nên đổi mật khẩu sau khi hoàn thành bài thi đang làm.</p>}
        <div className="profile-actions">{!required && <button className="button secondary" type="reset" onClick={onCancel} disabled={busy}>Hủy</button>}<button className="button primary" disabled={busy} type="submit"><LockKeyhole size={17} /> {busy ? 'Đang đổi...' : 'Đổi mật khẩu'}</button></div>
      </form>
    </Panel>;
}

export function Profile({ user, onChanged }: { user: User; onChanged: () => void }) {
  const location = useLocation();
  const navigate = useNavigate();
  const baseRoute = user.role === 'LECTURER' ? '/lecturer' : '/student';
  const tab = new URLSearchParams(location.search).get('tab') === 'security' ? 'security' : 'info';
  const [academic, setAcademic] = useState<{
    profile: { studentCode: string; administrativeClass?: { code: string; name: string } | null } | null;
  } | null>(null);
  const [loading, setLoading] = useState(user.role === 'STUDENT');
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (user.role !== 'STUDENT' || tab !== 'info') return;
    let active = true;
    setLoading(true);
    setError('');
    api<typeof academic>('/my/academic-profile')
      .then((data) => { if (active) setAcademic(data); })
      .catch((cause) => { if (active) setError(cause instanceof Error ? cause.message : 'Không tải được hồ sơ'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [user.id, user.role, tab, retry]);
  useEffect(() => {
    if (!['info', 'security'].includes(new URLSearchParams(location.search).get('tab') ?? '')) navigate(`${baseRoute}/profile?tab=info`, { replace: true });
  }, [baseRoute, location.search, navigate]);
  const fields = [
    ['Họ và tên', user.displayName],
    ['Email', user.email],
    ...(user.role === 'STUDENT' ? [['Mã sinh viên', academic?.profile?.studentCode], ['Lớp hành chính', academic?.profile?.administrativeClass?.code]] : []),
  ];
  return (
    <div className="account-profile-page">
      <PageIntro title="Hồ sơ của tôi" description="Thông tin tài khoản trong hệ thống khảo thí." />
      <div className="profile-tabs" role="tablist" aria-label="Hồ sơ của tôi" onKeyDown={(event) => {
        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
        event.preventDefault();
        const next = event.key === 'Home' ? 'info' : event.key === 'End' ? 'security' : tab === 'info' ? 'security' : 'info';
        navigate(`${baseRoute}/profile?tab=${next}`);
        requestAnimationFrame(() => document.getElementById(`profile-${next}-tab`)?.focus());
      }}><NavLink id="profile-info-tab" role="tab" aria-controls="profile-panel" aria-selected={tab === 'info'} tabIndex={tab === 'info' ? 0 : -1} className={tab === 'info' ? 'selected' : ''} to={`${baseRoute}/profile?tab=info`}>Thông tin cá nhân</NavLink><NavLink id="profile-security-tab" role="tab" aria-controls="profile-panel" aria-selected={tab === 'security'} tabIndex={tab === 'security' ? 0 : -1} className={tab === 'security' ? 'selected' : ''} to={`${baseRoute}/profile?tab=security`}>Bảo mật</NavLink></div>
      <div id="profile-panel" role="tabpanel" aria-labelledby={tab === 'info' ? 'profile-info-tab' : 'profile-security-tab'}>
      {tab === 'security' ? <ChangePassword key={`${user.id}-security`} role={user.role} onChanged={onChanged} onCancel={() => navigate(`${baseRoute}/profile?tab=info`)} /> : loading ? <PageLoading compact /> : error ? <Notice tone="error">Không tải được hồ sơ: {error} <button className="button secondary small" onClick={() => setRetry((value) => value + 1)}>Thử lại</button></Notice> : <Panel title="Thông tin cá nhân">
        <div className="profile-detail">
          <Avatar user={user} large />
          <div>
            <h2>{user.displayName}</h2>
            <Badge value={roleLabel(user.role)} />
          </div>
        </div>
        <dl className="profile-facts">{fields.map(([label, value]) => <Fragment key={label}><dt>{label}</dt><dd>{value || 'Chưa cập nhật'}</dd></Fragment>)}</dl>
        <Notice tone="info">Liên hệ quản trị viên để cập nhật thông tin cá nhân.</Notice>
        <NavLink className="profile-course-link" to={`${baseRoute}/classes`}>{user.role === 'STUDENT' ? 'Xem lớp học phần của tôi' : 'Xem lớp học phần phụ trách'} →</NavLink>
      </Panel>}
      </div>
    </div>
  );
}
