import { useCallback, useEffect, useState } from 'react';
import { api, handleUnauthorized, setCsrf, type Me } from './api';
import { Login } from './Login';
import { Accounts } from './Accounts';
import { Audit } from './Audit';
import { PasswordForm } from './PasswordForm';
import { ThemeToggle } from './theme';
import { IDLE_NOTICE, startIdleLogout } from '../../web/src/idle-logout';

type Tab = 'accounts' | 'audit' | 'password';
const TABS: { id: Tab; label: string }[] = [
  { id: 'accounts', label: 'Tài khoản' },
  { id: 'audit', label: 'Nhật ký' },
  { id: 'password', label: 'Đổi mật khẩu' },
];

export function App() {
  const [me, setMe] = useState<Me | null | undefined>(undefined);
  const [tab, setTab] = useState<Tab>('accounts');
  const [notice, setNotice] = useState('');

  const load = useCallback(() => {
    api<{ user: Me }>('/auth/me').then((r) => setMe(r.user)).catch(() => setMe(null));
  }, []);
  useEffect(() => {
    handleUnauthorized(() => { setNotice('Phiên đã hết hạn, vui lòng đăng nhập lại.'); setMe(null); });
    load();
  }, [load]);

  useEffect(() => {
    if (!me) return;
    return startIdleLogout({
      audience: 'OWNER',
      keepAlive: () => { void api('/auth/me').catch(() => undefined); },
      onIdle: () => {
        void api('/auth/logout', { method: 'POST' }).catch(() => undefined).finally(() => {
          setCsrf('');
          setNotice(IDLE_NOTICE);
          setMe(null);
        });
      },
    });
  }, [me]);

  async function logout() {
    try { await api('/auth/logout', { method: 'POST' }); } catch { /* phiên có thể đã hết hạn */ }
    setCsrf('');
    setMe(null);
  }

  if (me === undefined) return <div className="center muted">Đang tải…</div>;
  if (!me) return <Login notice={notice} onDone={(user) => { setNotice(''); setMe(user); }} />;
  if (me.mustChangePassword) {
    return (
      <main className="auth-page">
        <ThemeToggle />
        <section className="card auth-card">
          <h1>Đổi mật khẩu lần đầu</h1>
          <p className="muted">Mật khẩu hiện tại là mật khẩu tạm. Đặt mật khẩu mới để tiếp tục; bạn sẽ phải đăng nhập lại.</p>
          <PasswordForm onDone={() => { setNotice('Đã đổi mật khẩu. Đăng nhập lại bằng mật khẩu mới.'); setMe(null); }} />
        </section>
      </main>
    );
  }
  return (
    <div className="shell">
      <header className="topbar">
        <div className="brand"><span className="brand-mark">E</span><span>ExamAI <strong>Admin</strong></span></div>
        <nav className="tabs" aria-label="Chức năng">
          {TABS.map((item) => (
            <button key={item.id} type="button" className={tab === item.id ? 'tab active' : 'tab'} aria-current={tab === item.id ? 'page' : undefined} onClick={() => setTab(item.id)}>{item.label}</button>
          ))}
        </nav>
        <div className="who"><span className="muted">{me.email}</span><ThemeToggle /><button type="button" className="btn ghost" onClick={logout}>Đăng xuất</button></div>
      </header>
      <main className="content">
        {tab === 'accounts' && <Accounts />}
        {tab === 'audit' && <Audit />}
        {tab === 'password' && (
          <section className="card narrow">
            <h1>Đổi mật khẩu</h1>
            <p className="muted">Sau khi đổi, mọi phiên đăng nhập của Admin bị thu hồi.</p>
            <PasswordForm onDone={() => { setNotice('Đã đổi mật khẩu. Đăng nhập lại bằng mật khẩu mới.'); setMe(null); }} />
          </section>
        )}
      </main>
    </div>
  );
}
