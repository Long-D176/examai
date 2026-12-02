import { FormEvent, Fragment, useEffect, useId, useState } from 'react';
import { Check, Circle, Eye, EyeOff, LockKeyhole } from 'lucide-react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import { api } from '../api';
import { roleLabel } from '../format';
import type { Role, User } from '../types';
import { Avatar, Badge, Notice, PageIntro, PageLoading, Panel } from '../ui';

export function ChangePassword({ onChanged, onCancel, role, required = false, onLogout, logoutBusy = false }: { onChanged: () => void; onCancel: () => void; role: Role; required?: boolean; onLogout?: () => void; logoutBusy?: boolean }) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [visible, setVisible] = useState<Record<string, boolean>>({});
  const id = useId();
  const [passwords, setPasswords] = useState({ currentPassword: '', newPassword: '', confirmPassword: '' });
  const checks = [
    { label: 'Ít nhất 8 ký tự (bắt buộc)', met: passwords.newPassword.length >= 8 },
    { label: 'Khác mật khẩu hiện tại (bắt buộc)', met: !!passwords.newPassword && !!passwords.currentPassword && passwords.newPassword !== passwords.currentPassword },
    { label: 'Có chữ hoa và chữ thường', met: /\p{Lu}/u.test(passwords.newPassword) && /\p{Ll}/u.test(passwords.newPassword) },
    { label: 'Có số', met: /\p{N}/u.test(passwords.newPassword) },
    { label: 'Có ký tự đặc biệt', met: /[^\p{L}\p{N}\s]/u.test(passwords.newPassword) },
  ];
  const strength = !passwords.newPassword ? 0 : !checks[0].met ? 1 : 1 + checks.slice(2).filter((check) => check.met).length;
  const strengthLabel = ['Chưa nhập', 'Nên tăng độ mạnh', 'Cơ bản', 'Khá', 'Tốt'][strength];
  const samePassword = !!passwords.newPassword && passwords.newPassword === passwords.currentPassword;
  const mismatch = !!passwords.confirmPassword && passwords.confirmPassword !== passwords.newPassword;
  const Heading = required ? 'h1' : 'h2';
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    const currentPassword = String(values.get('currentPassword') ?? '');
    const newPassword = String(values.get('newPassword') ?? '');
    const confirmPassword = String(values.get('confirmPassword') ?? '');
    if (busy) return;
    if (!currentPassword || !newPassword || !confirmPassword) {
      const missing = !currentPassword ? 'currentPassword' : !newPassword ? 'newPassword' : 'confirmPassword';
      setError('Hãy nhập mật khẩu hiện tại, mật khẩu mới và xác nhận mật khẩu mới.');
      (form.elements.namedItem(missing) as HTMLElement | null)?.focus();
      return;
    }
    if (newPassword.length < 8) { setError('Mật khẩu mới phải có ít nhất 8 ký tự.'); return; }
    if (newPassword !== confirmPassword) { setError('Xác nhận mật khẩu mới không khớp.'); (form.elements.namedItem('confirmPassword') as HTMLElement | null)?.focus(); return; }
    if (newPassword === currentPassword) { setError('Mật khẩu mới phải khác mật khẩu hiện tại.'); (form.elements.namedItem('newPassword') as HTMLElement | null)?.focus(); return; }
    setBusy(true);
    setError('');
    try {
      await api('/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword, newPassword, confirmPassword }),
      });
      form.reset();
      setPasswords({ currentPassword: '', newPassword: '', confirmPassword: '' });
      onChanged();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Không thể đổi mật khẩu');
    } finally {
      setBusy(false);
    }
  }
  return <section className="panel password-card" aria-labelledby={`${id}-title`}>
      <div className="password-card-heading">
        <span className="password-card-icon"><LockKeyhole size={24} aria-hidden="true" /></span>
        <Heading id={`${id}-title`}>Đổi mật khẩu</Heading>
        {required ? <p role="alert">Bạn cần đổi mật khẩu tạm trong lần đăng nhập đầu tiên để tiếp tục.</p> : <p>Đặt mật khẩu mới cho tài khoản ExamAI của bạn.</p>}
      </div>
      {error && <Notice tone="error" onClose={() => setError('')}>{error}</Notice>}
      <form className="change-password-form" onSubmit={submit} aria-busy={busy} noValidate>
        {([['currentPassword', 'Mật khẩu hiện tại'], ['newPassword', 'Mật khẩu mới'], ['confirmPassword', 'Xác nhận mật khẩu mới']] as const).map(([name, label]) => <div className="password-field" key={name}>
          <label htmlFor={`${id}-${name}`}>{label}</label>
          <div className="password-input">
            <input id={`${id}-${name}`} name={name} type={visible[name] ? 'text' : 'password'} autoComplete={name === 'currentPassword' ? 'current-password' : 'new-password'} minLength={name === 'currentPassword' ? undefined : 8} required
              value={passwords[name]} onChange={(event) => setPasswords((value) => ({ ...value, [name]: event.target.value }))}
              aria-invalid={name === 'newPassword' ? samePassword : name === 'confirmPassword' ? mismatch : undefined}
              aria-describedby={name === 'newPassword' ? `${id}-guidance ${id}-new-feedback` : name === 'confirmPassword' ? `${id}-confirm-feedback` : undefined} />
            <button type="button" aria-label={`${visible[name] ? 'Ẩn' : 'Hiện'} ${label.toLowerCase()}`} aria-pressed={!!visible[name]} onClick={() => setVisible((value) => ({ ...value, [name]: !value[name] }))}>{visible[name] ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}</button>
          </div>
          {name === 'newPassword' && <>
            <div className="password-guidance" id={`${id}-guidance`}>
              <div className="password-strength-label"><span>Gợi ý độ mạnh</span><span aria-live="polite" aria-atomic="true">{strengthLabel}</span></div>
              <div className="password-strength-bars" data-strength={strength} aria-hidden="true">{[1, 2, 3, 4].map((step) => <span key={step} className={step <= strength ? 'filled' : ''} />)}</div>
              <ul className="password-checks">{checks.map((check) => <li key={check.label} className={check.met ? 'met' : ''}>{check.met ? <Check size={14} aria-label="Đạt" /> : <Circle size={14} aria-label="Chưa đạt" />}<span>{check.label}</span></li>)}</ul>
            </div>
            <p id={`${id}-new-feedback`} className="password-feedback error" aria-live="polite">{samePassword ? 'Mật khẩu mới phải khác mật khẩu hiện tại.' : ''}</p>
          </>}
          {name === 'confirmPassword' && <p id={`${id}-confirm-feedback`} className={`password-feedback ${mismatch ? 'error' : 'success'}`} aria-live="polite" aria-atomic="true">{passwords.confirmPassword ? mismatch ? 'Xác nhận mật khẩu mới không khớp.' : 'Mật khẩu xác nhận đã khớp.' : ''}</p>}
        </div>)}
        <p className="password-session-note">Đổi thành công sẽ kết thúc tất cả phiên đăng nhập. Bạn cần đăng nhập lại.</p>
        {role === 'STUDENT' && !required && <p className="password-session-note">Nên đổi mật khẩu sau khi hoàn thành bài thi đang làm.</p>}
        <div className="profile-actions">
          {required && onLogout && <button className="button secondary" type="button" onClick={onLogout} disabled={busy || logoutBusy}>{logoutBusy ? 'Đang đăng xuất…' : 'Đăng xuất'}</button>}
          {!required && <button className="button secondary" type="reset" onClick={onCancel} disabled={busy}>Hủy</button>}
          <button className="button primary" disabled={busy || logoutBusy} type="submit"><LockKeyhole size={17} aria-hidden="true" /> {busy ? 'Đang đổi...' : 'Đổi mật khẩu'}</button>
        </div>
      </form>
    </section>;
}

export function Profile({ user, onChanged }: { user: User; onChanged: () => void }) {
  const location = useLocation();
  const navigate = useNavigate();
  const baseRoute = user.role === 'LECTURER' ? '/lecturer' : '/student';
  const tab = new URLSearchParams(location.search).get('tab') === 'security' ? 'security' : 'info';
  const [academic, setAcademic] = useState<{
    profile: { studentCode: string } | null;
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
    ...(user.role === 'STUDENT' ? [['Mã sinh viên', academic?.profile?.studentCode]] : []),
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
        <Notice tone="info">Liên hệ kỹ thuật viên để cập nhật thông tin cá nhân.</Notice>
        <NavLink className="profile-course-link" to={`${baseRoute}/classes`}>{user.role === 'STUDENT' ? 'Xem lớp học phần của tôi' : 'Xem lớp học phần phụ trách'} →</NavLink>
      </Panel>}
      </div>
    </div>
  );
}
