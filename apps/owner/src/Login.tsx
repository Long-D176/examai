import { useState, type FormEvent } from 'react';
import { api, errorText, setCsrf, type Me } from './api';
import { ThemeToggle } from './theme';

export function Login({ notice, onDone }: { notice: string; onDone: (user: Me) => void }) {
  const [step, setStep] = useState<'password' | 'totp'>('password');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [challenge, setChallenge] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submitPassword(event: FormEvent) {
    event.preventDefault();
    setBusy(true); setError('');
    try {
      const result = await api<{ challenge: string }>('/auth/login', { method: 'POST', body: { email, password } });
      setChallenge(result.challenge); setPassword(''); setStep('totp');
    } catch (err) { setError(errorText(err)); } finally { setBusy(false); }
  }
  async function submitCode(event: FormEvent) {
    event.preventDefault();
    setBusy(true); setError('');
    try {
      const result = await api<{ user: Me; csrfToken: string }>('/auth/verify', { method: 'POST', body: { challenge, code: code.trim().replace(/\s+/g, '') } });
      setCsrf(result.csrfToken);
      onDone(result.user);
    } catch (err) { setError(errorText(err)); setCode(''); } finally { setBusy(false); }
  }

  return (
    <main className="auth-page">
      <ThemeToggle />
      <section className="card auth-card">
        <div className="brand"><span className="brand-mark">E</span><span>ExamAI <strong>Admin</strong></span></div>
        {notice && <p className="alert info" role="status">{notice}</p>}
        {step === 'password' ? (
          <form onSubmit={submitPassword} className="form">
            <h1>Đăng nhập</h1>
            <label>Email<input type="email" name="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} /></label>
            <label>Mật khẩu<input type="password" name="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} /></label>
            {error && <p className="alert error" role="alert">{error}</p>}
            <button className="btn primary" disabled={busy}>{busy ? 'Đang kiểm tra…' : 'Tiếp tục'}</button>
          </form>
        ) : (
          <form onSubmit={submitCode} className="form">
            <h1>Xác thực 2 bước</h1>
            <p className="muted">Nhập mã 6 số trong ứng dụng xác thực, hoặc một mã khôi phục.</p>
            <label>Mã xác thực<input name="code" inputMode="numeric" autoComplete="one-time-code" required autoFocus maxLength={24} value={code} onChange={(e) => setCode(e.target.value)} /></label>
            {error && <p className="alert error" role="alert">{error}</p>}
            <button className="btn primary" disabled={busy}>{busy ? 'Đang xác thực…' : 'Đăng nhập'}</button>
            <button type="button" className="btn ghost" onClick={() => { setStep('password'); setCode(''); setError(''); }}>Quay lại</button>
          </form>
        )}
      </section>
    </main>
  );
}
