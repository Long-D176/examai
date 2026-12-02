import { lazy, Suspense, useEffect, useLayoutEffect, useState } from 'react';
import { ThemeToggle } from './ThemeToggle';
import { api, setCsrfToken, watchRequestConflicts, watchSession, type ConflictPrompt } from './api';
import { IDLE_NOTICE, startIdleLogout } from './idle-logout';
import { Login } from './pages/Login';
import type { User } from './types';
import { Modal, Notice, PageLoading } from './ui';

const Shell = lazy(() => import('./Shell').then((module) => ({ default: module.Shell })));
const ChangePassword = lazy(() => import('./pages/account').then((module) => ({ default: module.ChangePassword })));

const passwordRequiredKey = 'examai-password-required';
function knownPasswordRequirement(value?: boolean) {
  try {
    if (value !== undefined) {
      if (value) sessionStorage.setItem(passwordRequiredKey, '1');
      else sessionStorage.removeItem(passwordRequiredKey);
      return value;
    }
    return sessionStorage.getItem(passwordRequiredKey) === '1';
  } catch { return false; }
}

export function App() {
  const [user, setUser] = useState<User | null>(null);
  const [loginNotice, setLoginNotice] = useState('');
  const [loading, setLoading] = useState(true);
  const [passwordRequiredLoading] = useState(() => knownPasswordRequirement());
  const [logoutBusy, setLogoutBusy] = useState(false);
  const [logoutError, setLogoutError] = useState('');
  const [conflicts, setConflicts] = useState<ConflictPrompt[]>([]);
  useLayoutEffect(() => watchRequestConflicts((prompt) => setConflicts((pending) => [...pending, prompt])), []);
  useEffect(() => {
    if (!loading) knownPasswordRequirement(!!user?.mustChangePassword);
  }, [loading, user?.mustChangePassword]);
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
    const stopIdle = startIdleLogout({
      audience: 'APP',
      isExempt: () => window.location.pathname.startsWith('/student/attempts/'),
      keepAlive: () => { void api('/auth/me').catch(() => undefined); },
      onIdle: () => {
        session.stop();
        void api('/auth/logout', { method: 'POST' }).catch(() => undefined).finally(() => {
          setCsrfToken('');
          setLoginNotice(IDLE_NOTICE);
          setUser(null);
        });
      },
    });
    return () => {
      stopIdle();
      session.stop();
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [user]);
  if (loading) return passwordRequiredLoading
    ? <div className="account-profile-page password-required-page"><section className="panel password-card" role="status"><h1>Đổi mật khẩu</h1><p>Đang kiểm tra phiên đăng nhập…</p><div className="skeleton-block line" /></section></div>
    : <PageLoading />;
  const passwordChanged = () => { setCsrfToken(''); setLoginNotice('Đổi mật khẩu thành công. Vui lòng đăng nhập lại.'); setUser(null); };
  async function logoutRequired() {
    setLogoutBusy(true);
    setLogoutError('');
    try {
      await api('/auth/logout', { method: 'POST' });
      setCsrfToken('');
      setUser(null);
    } catch (error) { setLogoutError((error as Error).message); }
    finally { setLogoutBusy(false); }
  }
  if (user?.mustChangePassword) return <main className="account-profile-page password-required-page">
    {logoutError && <Notice tone="error" onClose={() => setLogoutError('')}>{logoutError}</Notice>}
    <Suspense fallback={<PageLoading />}><ChangePassword role={user.role} required onChanged={passwordChanged} onCancel={() => undefined} onLogout={() => void logoutRequired()} logoutBusy={logoutBusy} /></Suspense>
  </main>;
  return (
    <>
      {!user && <ThemeToggle signedIn={false} />}
      {user ? <Suspense fallback={<PageLoading />}><Shell user={user} onLogout={() => setUser(null)} onPasswordChanged={passwordChanged} /></Suspense> : <Login onLogin={(value) => { setLoginNotice(''); setUser(value); }} notice={loginNotice} />}
      {conflicts[0] && <Modal title="Xác nhận khi có trùng lịch" onClose={() => finishConflict(false)}>
        <p>{conflicts[0].message}</p>
        <ul>{conflicts[0].items.map((item, index) => <li key={index}>{item}</li>)}</ul>
        <div className="form-actions">
          <button className="button secondary" onClick={() => finishConflict(false)}>Huỷ</button>
          <button className="button primary" onClick={() => finishConflict(true)}>{conflicts[0].confirmLabel}</button>
        </div>
      </Modal>}
    </>
  );
  function finishConflict(confirmed: boolean) {
    conflicts[0]?.settle(confirmed);
    setConflicts((pending) => pending.slice(1));
  }
}
