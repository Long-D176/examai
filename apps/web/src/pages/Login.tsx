import { FormEvent, useEffect, useState } from 'react';
import { AlertCircle, Check, ChevronRight, Eye, EyeOff, Mail, LockKeyhole, ShieldCheck, X } from 'lucide-react';
import { api, setCsrfToken } from '../api';
import type { User } from '../types';

export type LoginFieldErrors = { email?: string; password?: string };

export const rememberedEmailKey = 'examai-remembered-email';

export function Login({ onLogin, notice }: { onLogin: (user: User) => void; notice?: string }) {
  const [busy, setBusy] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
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
    const closeOnEscape = (event: KeyboardEvent) => {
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

  return (
    <main className="exam-login-page flex min-h-[100dvh] items-center justify-center bg-[#F5F5F5] p-4 text-[#262626] sm:p-5 lg:p-6">
      {notice && <div className="login-success-notice" role="status">{notice}</div>}
      <div className="exam-login-shell relative grid w-full max-w-[1400px] overflow-hidden rounded-3xl border border-[#E9E9E9] bg-white shadow-[0_24px_70px_rgba(16,42,67,0.14)] lg:h-[calc(100dvh-3rem)] lg:min-h-[640px] lg:max-h-[760px] lg:grid-cols-[minmax(0,3fr)_minmax(380px,2fr)]">
        <section className="exam-brand-section relative isolate flex min-h-[320px] flex-col overflow-hidden bg-white px-7 py-8 sm:px-10 sm:py-10 lg:min-h-0 lg:px-12 lg:py-9 xl:px-16">
          <div className="exam-brand-logo relative z-[1] text-[2rem] font-semibold tracking-[-0.03em] text-[#2A2A2A] sm:text-[2.25rem]">
            Exam<span className="text-[#1A4BE0]">AI</span>
          </div>
          <span
            className="relative z-[1] mt-5 h-1 w-16 rounded-full bg-[#0F9D8A]"
            aria-hidden="true"
          />

          <div className="relative z-[1] mt-8 max-w-[35rem] sm:mt-10 lg:mt-[clamp(2rem,5vh,3rem)]">
            <h1 className="exam-brand-title m-0 max-w-[12ch] text-[2.35rem] font-semibold leading-[1.08] tracking-[-0.03em] text-[#2A2A2A] sm:text-[3rem] xl:text-[clamp(3.2rem,3.15vw,3.75rem)]">
              Sẵn sàng cho kỳ thi tiếp theo?
            </h1>
            <p className="exam-brand-copy mb-0 mt-5 max-w-[34rem] text-base leading-7 text-[#767676] sm:text-lg sm:leading-8">
              Đăng nhập để quản lý đề thi, theo dõi kết quả và tiếp tục hành trình học tập.
            </p>
          </div>

          <ExamIllustration />
        </section>

        <section className="exam-login-panel relative flex items-center justify-center bg-[#F8FAFC] px-5 py-8 sm:px-8 sm:py-12 lg:px-8 lg:pb-16 xl:px-12">
          <form
            className="exam-login-card mx-auto w-full max-w-[440px] rounded-2xl border border-[#E6E6E6] bg-white p-6 shadow-[0_14px_36px_rgba(16,42,67,0.09)] sm:p-9 lg:p-8 xl:p-10"
            onSubmit={submit}
            noValidate
          >
            <h2 className="m-0 text-[1.65rem] font-semibold tracking-[-0.035em] text-[#2A2A2A] sm:text-[2rem]">
              Đăng nhập vào ExamAI
            </h2>

            {submitError && (
              <div
                className="mt-5 flex gap-2.5 rounded-lg border border-[#F1A7A7] bg-[#FFF5F5] px-3 py-2.5 text-sm leading-5 text-[#B42318]"
                role="alert"
              >
                <AlertCircle className="mt-0.5 shrink-0" size={17} aria-hidden="true" />
                <span>
                  <strong>
                    {submitError.kind === 'network' ? 'Lỗi kết nối. ' : 'Đăng nhập thất bại. '}
                  </strong>
                  {submitError.message}
                </span>
              </div>
            )}

            <div className="mt-7 grid gap-5">
              <div>
                <label
                  className="mb-2 block text-sm font-semibold text-[#2A2A2A]"
                  htmlFor="login-email"
                >
                  Email
                </label>
                <div className="relative">
                  <Mail
                    className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-[#767676]"
                    size={20}
                    strokeWidth={1.8}
                    aria-hidden="true"
                  />
                  <input
                    className="login-field-input !h-[52px] !rounded-lg !py-0 !pl-12 !pr-3.5 !text-[0.9375rem] !outline-none focus-visible:!outline focus-visible:!outline-[3px] focus-visible:!outline-[#1A4BE0]/20"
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
                  <p
                    className="mb-0 mt-1.5 text-sm text-[#B42318]"
                    id="login-email-error"
                    role="alert"
                  >
                    {fieldErrors.email}
                  </p>
                )}
              </div>

              <div>
                <label
                  className="mb-2 block text-sm font-semibold text-[#2A2A2A]"
                  htmlFor="login-password"
                >
                  Mật khẩu
                </label>
                <div className="relative">
                  <LockKeyhole
                    className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-[#767676]"
                    size={20}
                    strokeWidth={1.8}
                    aria-hidden="true"
                  />
                  <input
                    className="login-field-input !h-[52px] !rounded-lg !py-0 !pl-12 !pr-12 !text-[0.9375rem] !outline-none focus-visible:!outline focus-visible:!outline-[3px] focus-visible:!outline-[#1A4BE0]/20"
                    id="login-password"
                    name="password"
                    type={showPassword ? 'text' : 'password'}
                    value={values.password}
                    onChange={(event) => updateField('password', event.target.value)}
                    onBlur={(event) =>
                      setFieldErrors((current) => ({
                        ...current,
                        password: validateField('password', event.target.value),
                      }))
                    }
                    placeholder="Nhập mật khẩu"
                    autoComplete="current-password"
                    aria-invalid={Boolean(fieldErrors.password)}
                    aria-describedby={fieldErrors.password ? 'login-password-error' : undefined}
                  />
                  <button
                    className="login-password-toggle absolute right-1 top-1.5 grid h-10 w-10 place-items-center rounded-lg border-0 bg-transparent text-[#767676] hover:bg-[#F7F7F7] hover:text-[#1A4BE0] focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-[#1A4BE0]/20"
                    type="button"
                    onClick={() => setShowPassword((current) => !current)}
                    aria-label={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                    aria-pressed={showPassword}
                  >
                    {showPassword ? (
                      <EyeOff size={19} aria-hidden="true" />
                    ) : (
                      <Eye size={19} aria-hidden="true" />
                    )}
                  </button>
                </div>
                {fieldErrors.password && (
                  <p
                    className="mb-0 mt-1.5 text-sm text-[#B42318]"
                    id="login-password-error"
                    role="alert"
                  >
                    {fieldErrors.password}
                  </p>
                )}
              </div>
            </div>

            <div className="mt-4 flex items-center justify-between gap-3 text-[0.8125rem] sm:gap-4 sm:text-sm">
              <label
                className="login-remember flex cursor-pointer items-center gap-2 whitespace-nowrap text-[#767676] sm:gap-2.5"
                htmlFor="login-remember"
              >
                <input
                  className="login-remember-checkbox !h-5 !w-5 shrink-0 cursor-pointer !rounded !border-[#C0C0C0] !p-0 accent-[#1A4BE0]"
                  id="login-remember"
                  type="checkbox"
                  checked={rememberLogin}
                  onChange={(event) => updateRememberLogin(event.target.checked)}
                />
                <span>Ghi nhớ đăng nhập</span>
              </label>
              <button
                className="login-forgot shrink-0 rounded border-0 bg-transparent p-0 font-semibold text-[#1A4BE0] underline-offset-4 hover:underline focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-[#1A4BE0]/20"
                type="button"
                onClick={() => setForgotOpen(true)}
              >
                Quên mật khẩu?
              </button>
            </div>

            <button
              className="mt-6 flex h-[52px] w-full items-center justify-center gap-2 rounded-lg border border-[#1A4BE0] bg-[#1A4BE0] px-4 text-sm font-semibold text-white shadow-[0_8px_18px_rgba(20,99,255,0.2)] hover:bg-[#153DB8] focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-[#1A4BE0]/30 disabled:cursor-not-allowed disabled:opacity-65"
              type="submit"
              disabled={busy}
            >
              {busy ? (
                'Đang đăng nhập…'
              ) : (
                <>
                  Tiếp tục <ChevronRight size={19} aria-hidden="true" />
                </>
              )}
            </button>

            <div className="login-divider my-5 h-px bg-[#E6E6E6]" aria-hidden="true" />

            <p className="login-help mb-0 text-center text-sm leading-6 text-[#767676]">
              Bạn gặp khó khăn?{' '}
              <span className="font-semibold text-[#1A4BE0]">Liên hệ quản trị viên</span>
            </p>

            <div className="login-security mt-5 flex items-center justify-center gap-2 text-sm text-[#767676]">
              <ShieldCheck size={19} className="text-[#0F9D8A]" aria-hidden="true" />
              <span>Kết nối được bảo mật</span>
            </div>
          </form>

          <p className="login-footer absolute bottom-5 left-0 right-0 hidden text-center text-xs text-[#767676] lg:block">
            © {new Date().getFullYear()} ExamAI · Nền tảng khảo thí trực tuyến
          </p>
        </section>

        <p className="login-footer col-span-full m-0 bg-[#F8FAFC] px-5 pb-6 text-center text-xs text-[#767676] lg:hidden">
          © {new Date().getFullYear()} ExamAI · Nền tảng khảo thí trực tuyến
        </p>
      </div>

      {forgotOpen && (
        <div
          className="login-dialog-backdrop fixed inset-0 z-50 grid place-items-center bg-[#131313]/55 p-5"
          role="presentation"
          onMouseDown={(event) => {
            if (event.currentTarget === event.target) setForgotOpen(false);
          }}
        >
          <section
            className="login-dialog w-full max-w-[430px] rounded-2xl border border-[#E6E6E6] bg-white p-6 text-[#2A2A2A] shadow-[0_24px_70px_rgba(3,15,30,0.24)] sm:p-8"
            role="dialog"
            aria-modal="true"
            aria-labelledby="forgot-password-title"
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <span className="mb-4 grid h-11 w-11 place-items-center rounded-xl bg-[#F4F4F4] text-[#1A4BE0]">
                  <LockKeyhole size={22} aria-hidden="true" />
                </span>
                <h2 className="m-0 text-xl font-semibold" id="forgot-password-title">
                  Khôi phục mật khẩu
                </h2>
              </div>
              <button
                className="login-dialog-close grid h-10 w-10 shrink-0 place-items-center rounded-lg border-0 bg-[#F5F5F5] text-[#767676] hover:bg-[#EFEFEF]"
                type="button"
                onClick={() => setForgotOpen(false)}
                aria-label="Đóng hộp thoại"
                autoFocus
              >
                <X size={20} aria-hidden="true" />
              </button>
            </div>
            <p className="login-dialog-copy mb-0 mt-4 text-sm leading-6 text-[#767676]">
              ExamAI chưa hỗ trợ tự đặt lại mật khẩu. Vui lòng liên hệ quản trị viên và cung cấp
              email tài khoản để được cấp lại quyền truy cập.
            </p>
            <button
              className="mt-6 h-11 w-full rounded-lg border border-[#1A4BE0] bg-[#1A4BE0] px-4 text-sm font-semibold text-white hover:bg-[#153DB8]"
              type="button"
              onClick={() => setForgotOpen(false)}
            >
              Đã hiểu
            </button>
          </section>
        </div>
      )}
    </main>
  );
}

export function ExamIllustration() {
  const options = ['Hồi quy tuyến tính', 'Cây quyết định', 'Phân cụm K-means', 'Máy vectơ hỗ trợ'];
  return (
    <div className="exam-illustration" aria-hidden="true">
      <div className="ei-frame">
        <div className="ei-head">
          <span>Kiểm tra giữa kỳ · Học máy</span>
          <span className="ei-chips">
            <span>24:18</span>
            <span><Check size={13} strokeWidth={3} />Đã lưu</span>
          </span>
        </div>
        <div className="ei-body">
          <div>
            <p>Câu 7 / 20</p>
            <p>Thuật toán nào sau đây thuộc nhóm học không giám sát?</p>
            <div className="ei-options">
              {options.map((option, index) => (
                <div key={option} className={index === 2 ? 'sel' : undefined}>
                  <i>{'ABCD'[index]}</i>
                  {option}
                </div>
              ))}
            </div>
          </div>
          <div className="ei-grid">
            {Array.from({ length: 20 }, (_, index) => (
              <span key={index} className={index === 6 ? 'now' : index < 6 ? 'done' : undefined}>{index + 1}</span>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
