import { CSSProperties, FormEvent, KeyboardEvent, useEffect, useState } from 'react';
import { AlertCircle, ArrowBigUp, ArrowRight, Eye, EyeOff, LockKeyhole, Mail, ShieldCheck, X } from 'lucide-react';
import { api, setCsrfToken } from '../api';
import type { User } from '../types';
import './login.css';

export type LoginFieldErrors = { email?: string; password?: string };

export const rememberedEmailKey = 'examai-remembered-email';

export function Login({ onLogin, notice }: { onLogin: (user: User) => void; notice?: string }) {
  const [busy, setBusy] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [capsLock, setCapsLock] = useState(false);
  const [values, setValues] = useState(() => {
    try {
      return { email: localStorage.getItem(rememberedEmailKey) ?? '', password: '' };
    } catch {
      return { email: '', password: '' };
    }
  });
  const [rememberLogin, setRememberLogin] = useState(() => {
    try {
      return Boolean(localStorage.getItem(rememberedEmailKey));
    } catch {
      return false;
    }
  });
  const [forgotOpen, setForgotOpen] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<LoginFieldErrors>({});
  const [submitError, setSubmitError] = useState<{
    kind: 'login' | 'network';
    message: string;
  } | null>(null);

  useEffect(() => {
    if (!forgotOpen) return undefined;
    const closeOnEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') setForgotOpen(false);
    };
    document.addEventListener('keydown', closeOnEscape);
    return () => document.removeEventListener('keydown', closeOnEscape);
  }, [forgotOpen]);

  function validateField(name: keyof LoginFieldErrors, value: string) {
    if (name === 'email') {
      if (!value.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim())) {
        return 'Vui lòng nhập email hợp lệ.';
      }
    }
    if (name === 'password' && !value) return 'Vui lòng nhập mật khẩu.';
    return undefined;
  }

  function validateForm(nextValues = values) {
    const nextErrors: LoginFieldErrors = {
      email: validateField('email', nextValues.email),
      password: validateField('password', nextValues.password),
    };
    setFieldErrors(nextErrors);
    return !nextErrors.email && !nextErrors.password;
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const submittedValues = {
      email: String(form.get('email') ?? ''),
      password: String(form.get('password') ?? ''),
    };
    setValues(submittedValues);
    if (busy || !validateForm(submittedValues)) return;
    setBusy(true);
    setSubmitError(null);
    try {
      const result = await api<{ user: User; csrfToken: string }>('/auth/login', {
        method: 'POST',
        body: JSON.stringify({
          email: submittedValues.email.trim(),
          password: submittedValues.password,
        }),
      });
      setCsrfToken(result.csrfToken);
      try {
        if (rememberLogin) localStorage.setItem(rememberedEmailKey, submittedValues.email.trim());
        else localStorage.removeItem(rememberedEmailKey);
      } catch {
        /* Login still succeeds when browser storage is unavailable. */
      }
      onLogin(result.user);
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Không thể đăng nhập';
      const isNetworkError =
        e instanceof TypeError ||
        message === 'Không thể kết nối máy chủ' ||
        message.toLowerCase().includes('failed to fetch');
      const loginMessage =
        message === 'Email hoặc mật khẩu không đúng'
          ? 'Email hoặc mật khẩu không chính xác.'
          : message;
      setSubmitError({
        kind: isNetworkError ? 'network' : 'login',
        message: isNetworkError
          ? 'Không thể kết nối đến hệ thống. Vui lòng thử lại.'
          : loginMessage,
      });
    } finally {
      setBusy(false);
    }
  }

  function updateField(name: keyof typeof values, value: string) {
    setValues((current) => ({ ...current, [name]: value }));
    if (fieldErrors[name]) {
      setFieldErrors((current) => ({ ...current, [name]: undefined }));
    }
    if (submitError) setSubmitError(null);
  }

  function updateRememberLogin(checked: boolean) {
    setRememberLogin(checked);
    if (!checked) {
      try {
        localStorage.removeItem(rememberedEmailKey);
      } catch {
        /* The checkbox still works when browser storage is unavailable. */
      }
    }
  }

  function trackCapsLock(event: KeyboardEvent<HTMLInputElement>) {
    setCapsLock(event.getModifierState('CapsLock'));
  }

  return (
    <main className="lg-page">
      {notice && <div className="login-success-notice" role="status">{notice}</div>}

      <section className="lg-block" aria-label="ExamAI">
        <div className="lg-mark" data-enter>
          <svg viewBox="0 0 32 32" aria-hidden="true">
            <rect width="32" height="32" rx="9" fill="#fff" />
            <circle cx="11" cy="16" r="5" fill="#1A4BE0" />
            <circle cx="22" cy="16" r="4.2" fill="none" stroke="#1A4BE0" strokeWidth="2" />
          </svg>
          <span>Exam<b>AI</b></span>
        </div>
        <div className="lg-hero">
          <h1 data-enter style={{ '--d': 1 } as CSSProperties}>
            Sẵn sàng<br />cho kỳ thi<br />
            <span className="lg-underline">
              tiếp theo.
              <svg viewBox="0 0 200 20" preserveAspectRatio="none" aria-hidden="true">
                <path d="M3 14 C 50 4, 120 4, 197 10" />
              </svg>
            </span>
          </h1>
          <p data-enter style={{ '--d': 2 } as CSSProperties}>
            Nền tảng khảo thí trực tuyến dành cho giảng viên và sinh viên.
          </p>
        </div>
        <div className="lg-meta" data-enter style={{ '--d': 3 } as CSSProperties}>
          <span><ShieldCheck size={15} aria-hidden="true" />Kết nối được mã hoá</span>
          <span>© {new Date().getFullYear()} ExamAI</span>
        </div>
        <AnswerSheet />
      </section>

      <section className="lg-side">
        <p className="lg-side-top m-0">
          Gặp sự cố khi đăng nhập? <strong>Liên hệ kỹ thuật viên</strong>
        </p>

        <div className="lg-form-wrap">
          <h2 data-enter>Đăng nhập</h2>
          <p className="lg-sub" data-enter style={{ '--d': 1 } as CSSProperties}>
            Dùng email trường và mật khẩu đã được cấp cho bạn.
          </p>

          <form onSubmit={submit} noValidate data-enter style={{ '--d': 2 } as CSSProperties}>
            {submitError && (
              <div className="lg-alert" role="alert">
                <AlertCircle size={18} aria-hidden="true" />
                <span>
                  <strong>
                    {submitError.kind === 'network' ? 'Lỗi kết nối. ' : 'Đăng nhập thất bại. '}
                  </strong>
                  {submitError.message}
                </span>
              </div>
            )}

            <div className={`lg-field${fieldErrors.email ? ' has-error' : ''}`}>
              <label htmlFor="login-email">Email</label>
              <div className="lg-control">
                <Mail className="lg-icon" size={19} strokeWidth={1.8} aria-hidden="true" />
                <input
                  className="lg-input"
                  id="login-email"
                  name="email"
                  type="email"
                  value={values.email}
                  onChange={(event) => updateField('email', event.target.value)}
                  onBlur={(event) =>
                    setFieldErrors((current) => ({
                      ...current,
                      email: validateField('email', event.target.value),
                    }))
                  }
                  placeholder="name@school.edu.vn"
                  autoComplete="username"
                  inputMode="email"
                  aria-invalid={Boolean(fieldErrors.email)}
                  aria-describedby={fieldErrors.email ? 'login-email-error' : undefined}
                />
              </div>
              {fieldErrors.email && (
                <p className="lg-err" id="login-email-error" role="alert">{fieldErrors.email}</p>
              )}
            </div>

            <div className={`lg-field${fieldErrors.password ? ' has-error' : ''}`}>
              <label htmlFor="login-password">Mật khẩu</label>
              <div className="lg-control">
                <LockKeyhole className="lg-icon" size={19} strokeWidth={1.8} aria-hidden="true" />
                <input
                  className="lg-input"
                  id="login-password"
                  name="password"
                  type={showPassword ? 'text' : 'password'}
                  value={values.password}
                  onChange={(event) => updateField('password', event.target.value)}
                  onKeyDown={trackCapsLock}
                  onKeyUp={trackCapsLock}
                  onBlur={(event) => {
                    setCapsLock(false);
                    setFieldErrors((current) => ({
                      ...current,
                      password: validateField('password', event.target.value),
                    }));
                  }}
                  placeholder="Nhập mật khẩu"
                  autoComplete="current-password"
                  aria-invalid={Boolean(fieldErrors.password)}
                  aria-describedby={fieldErrors.password ? 'login-password-error' : undefined}
                />
                <button
                  className="lg-eye"
                  type="button"
                  onClick={() => setShowPassword((current) => !current)}
                  aria-label={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                  aria-pressed={showPassword}
                >
                  {showPassword ? <EyeOff size={19} aria-hidden="true" /> : <Eye size={19} aria-hidden="true" />}
                </button>
              </div>
              {capsLock && (
                <p className="lg-caps" role="status">
                  <ArrowBigUp size={15} aria-hidden="true" />Caps Lock đang bật
                </p>
              )}
              {fieldErrors.password && (
                <p className="lg-err" id="login-password-error" role="alert">{fieldErrors.password}</p>
              )}
            </div>

            <div className="lg-row">
              <label className="lg-check" htmlFor="login-remember">
                <input
                  id="login-remember"
                  type="checkbox"
                  checked={rememberLogin}
                  onChange={(event) => updateRememberLogin(event.target.checked)}
                />
                <span>Ghi nhớ đăng nhập</span>
              </label>
              <button className="lg-textbtn lg-draw" type="button" onClick={() => setForgotOpen(true)}>
                Quên mật khẩu?
              </button>
            </div>

            <button className="lg-primary" type="submit" disabled={busy}>
              {busy ? (
                <>
                  <span className="lg-spinner" aria-hidden="true" />
                  Đang đăng nhập…
                </>
              ) : (
                <>
                  Tiếp tục <ArrowRight size={18} aria-hidden="true" />
                </>
              )}
            </button>
          </form>
        </div>

        <p className="lg-side-foot m-0">
          Nền tảng khảo thí trực tuyến · © {new Date().getFullYear()} ExamAI
        </p>
      </section>

      {forgotOpen && (
        <div
          className="lg-backdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (event.currentTarget === event.target) setForgotOpen(false);
          }}
        >
          <section
            className="lg-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="forgot-password-title"
          >
            <div className="lg-dialog-head">
              <div>
                <span className="lg-dialog-ic">
                  <LockKeyhole size={22} aria-hidden="true" />
                </span>
                <h2 id="forgot-password-title">Khôi phục mật khẩu</h2>
              </div>
              <button
                className="lg-close"
                type="button"
                onClick={() => setForgotOpen(false)}
                aria-label="Đóng hộp thoại"
                autoFocus
              >
                <X size={20} aria-hidden="true" />
              </button>
            </div>
            <p>
              ExamAI chưa hỗ trợ tự đặt lại mật khẩu. Vui lòng liên hệ kỹ thuật viên và cung cấp
              email tài khoản để được cấp lại quyền truy cập.
            </p>
            <button className="lg-primary" type="button" onClick={() => setForgotOpen(false)}>
              Đã hiểu
            </button>
          </section>
        </div>
      )}
    </main>
  );
}

/** Decorative answer sheet: bubbles fill once on load, then one row changes every 3.2s. */
const sheetAnswers = [2, 0, 3, 1, 2, 0, 1, 3, 2, 1, 0];

function AnswerSheet() {
  const reduceMotion =
    typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const [answers, setAnswers] = useState(sheetAnswers);
  const [filled, setFilled] = useState(reduceMotion ? sheetAnswers.length : 0);

  useEffect(() => {
    if (reduceMotion) return undefined;
    const timers: number[] = [];
    sheetAnswers.forEach((_, row) => {
      timers.push(window.setTimeout(() => setFilled(row + 1), 500 + row * 110));
    });
    let row = 0;
    const loop = window.setInterval(() => {
      const target = row;
      setAnswers((current) =>
        current.map((answer, index) =>
          index === target ? (answer + 1 + Math.floor(Math.random() * 3)) % 4 : answer,
        ),
      );
      row = (row + 3) % sheetAnswers.length;
    }, 3200);
    return () => {
      timers.forEach((timer) => window.clearTimeout(timer));
      window.clearInterval(loop);
    };
  }, [reduceMotion]);

  return (
    <div className="lg-sheet" aria-hidden="true">
      <div className="lg-sheet-row is-head">
        <span>00</span><span>A</span><span>B</span><span>C</span><span>D</span>
      </div>
      {answers.map((answer, row) => (
        <div className="lg-sheet-row" key={row}>
          <span>{String(row + 1).padStart(2, '0')}</span>
          {[0, 1, 2, 3].map((option) => (
            <i key={option} className={row < filled && option === answer ? 'is-on' : undefined} />
          ))}
        </div>
      ))}
    </div>
  );
}
