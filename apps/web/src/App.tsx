import { useEffect, useLayoutEffect, useState } from 'react';
import { ThemeToggle } from './ThemeToggle';
import { api, setCsrfToken, watchSession } from './api';
import { Login } from './pages/Login';
import { Shell } from './Shell';
import type { User } from './types';
import { PageLoading } from './ui';
import { ChangePassword } from './pages/account';

export function App() {
  const [user, setUser] = useState<User | null>(null);
  const [loginNotice, setLoginNotice] = useState('');
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let active = true;
    api<{ user: User }>('/auth/me')
      .then((d) => { if (active) setUser(d.user); })
      .catch(() => undefined)
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);
  useLayoutEffect(() => {
    if (!user) return;
    const session = watchSession(user, (notice) => {
      setCsrfToken('');
      setLoginNotice(notice);
      setUser(null);
    });
    const onFocus = () => { void session.check(); };
    const onVisible = () => { if (document.visibilityState === 'visible') onFocus(); };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      session.stop();
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [user]);
  if (loading) return <PageLoading />;
  const passwordChanged = () => { setCsrfToken(''); setLoginNotice('Đổi mật khẩu thành công. Vui lòng đăng nhập lại.'); setUser(null); };
  if (user?.mustChangePassword) return <main className="account-profile-page"><p role="alert">Bạn cần đổi mật khẩu trước khi tiếp tục.</p><ChangePassword role={user.role} required onChanged={passwordChanged} onCancel={() => undefined} /></main>;
  return (
    <>
      {!user && <ThemeToggle signedIn={false} />}
      {user ? <Shell user={user} onLogout={() => setUser(null)} onPasswordChanged={() => { setLoginNotice('Đổi mật khẩu thành công. Vui lòng đăng nhập lại.'); setUser(null); }} /> : <Login onLogin={(value) => { setLoginNotice(''); setUser(value); }} notice={loginNotice} />}
    </>
  );
}
