import { NotificationBell } from './NotificationBell';
import { Suspense, lazy, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { BarChart3, BookOpen, ChevronRight, ClipboardCheck, FileQuestion, History, Home, LockKeyhole, LogOut, Menu, ScrollText, School, Sparkles, UserRound, Users, X } from 'lucide-react';
import { Navigate, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { ThemeToggle } from './ThemeToggle';
import { useReplayAnimation } from './hooks';
import { api, NETWORK_ERROR_MESSAGE, setCsrfToken, watchRequestRecovery } from './api';
import { roleLabel } from './format';
import type { User } from './types';
import { Avatar, Brand, Notice, PageLoading } from './ui';

// Chỉ tải mã của trang đang mở, gồm trình soạn và các màn hình quản trị.
const ChangePassword = lazy(() => import('./pages/account').then((module) => ({ default: module.ChangePassword })));
const Profile = lazy(() => import('./pages/account').then((module) => ({ default: module.Profile })));
const AiQuestions = lazy(() => import('./pages/lecturer/AiQuestions').then((module) => ({ default: module.AiQuestions })));
const Classes = lazy(() => import('./pages/lecturer/Classes').then((module) => ({ default: module.Classes })));
const ExamDetail = lazy(() => import('./pages/lecturer/ExamDetail').then((module) => ({ default: module.ExamDetail })));
const Exams = lazy(() => import('./pages/lecturer/Exams').then((module) => ({ default: module.Exams })));
const LecturerDashboard = lazy(() => import('./pages/lecturer/LecturerDashboard').then((module) => ({ default: module.LecturerDashboard })));
const QuestionBank = lazy(() => import('./pages/lecturer/QuestionBank').then((module) => ({ default: module.QuestionBank })));
const LecturerReports = lazy(() => import('./pages/lecturer/LecturerReports').then((module) => ({ default: module.LecturerReports })));
const Reports = lazy(() => import('./pages/lecturer/Reports').then((module) => ({ default: module.Reports })));
const AttemptRoom = lazy(() => import('./pages/student/AttemptRoom').then((module) => ({ default: module.AttemptRoom })));
const MyCourseSections = lazy(() => import('./pages/student/MyCourseSections').then((module) => ({ default: module.MyCourseSections })));
const StudentExams = lazy(() => import('./pages/student/StudentExams').then((module) => ({ default: module.StudentExams })));
const StudentHistory = lazy(() => import('./pages/student/StudentExams').then((module) => ({ default: module.StudentHistory })));
const StudentPreflight = lazy(() => import('./pages/student/StudentExams').then((module) => ({ default: module.StudentPreflight })));
const QuestionComposer = lazy(() => import('./pages/lecturer/QuestionComposer').then((m) => ({ default: m.QuestionComposer })));
export const AdminDashboard = lazy(() => import('./AdminPages').then((m) => ({ default: m.AdminDashboard })));

export const AdminUsers = lazy(() => import('./AdminPages').then((m) => ({ default: m.AdminUsers })));

export const AdminSemesters = lazy(() => import('./AdminCatalogPages').then((m) => ({ default: m.AdminSemesters })));

export const AdminSubjects = lazy(() => import('./AdminCatalogPages').then((m) => ({ default: m.AdminSubjects })));


export const AdminAuditLogs = lazy(() => import('./AdminPages').then((m) => ({ default: m.AdminAuditLogs })));

export const AdminCourseSectionsPage = lazy(() => import('./AdminCourseSections').then((m) => ({ default: m.AdminCourseSectionsPage })));

export const AdminCourseSectionDetail = lazy(() => import('./AdminCourseSections').then((m) => ({ default: m.AdminCourseSectionDetail })));

export const lecturerNav = [
  ['/lecturer/dashboard', 'Tổng quan', Home],
  ['/lecturer/exams', 'Kỳ thi', ClipboardCheck],
  ['/lecturer/questions', 'Ngân hàng câu hỏi', FileQuestion],
  ['/lecturer/ai-questions', 'Sinh câu hỏi bằng AI', Sparkles],
  ['/lecturer/classes', 'Lớp của tôi', Users],
  ['/lecturer/reports', 'Báo cáo', BarChart3],
] as const;

export const studentNav = [
  ['/student/exams', 'Kỳ thi của tôi', ClipboardCheck],
  ['/student/history', 'Lịch sử làm bài', History],
  ['/student/classes', 'Lớp học phần của tôi', BookOpen],
] as const;

export const adminNav = [
  ['/admin/dashboard', 'Tổng quan', Home],
  ['/admin/users', 'Tài khoản', Users],
] as const;

export const adminTrainingNav = [
  ['/admin/semesters', 'Học kỳ'],
  ['/admin/subjects', 'Môn học'],
  ['/admin/course-sections', 'Lớp học phần'],
] as const;

export const adminWorkspaceNav = [
  ['/admin/exams', 'Kỳ thi', ClipboardCheck],
  ['/admin/reports', 'Báo cáo kết quả', BarChart3],
  ['/admin/audit-logs', 'Nhật ký hệ thống', ScrollText],
] as const;

/**
 * Khối nền trượt theo mục đang chọn trên sidebar (mẫu "Tabs sliding"). Đo vị trí của liên kết .active
 * so với khung của nav rồi đặt vào biến CSS; CSS lo phần chuyển động.
 * Lần đặt đầu tiên không có transition để khối không bay từ góc trên xuống.
 */
function NavIndicator({ path, deps }: { path: string; deps: unknown }) {
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const indicator = ref.current;
    const nav = indicator?.parentElement;
    if (!indicator || !nav) return;
    const place = () => {
      const active = nav.querySelector<HTMLElement>('a.active');
      if (!active || !active.offsetParent) { indicator.dataset.visible = 'false'; return; }
      // Đo theo khung của nav: transform chung (ngăn kéo trượt vào) triệt tiêu nhau khi lấy hiệu.
      const navBox = nav.getBoundingClientRect();
      const box = active.getBoundingClientRect();
      indicator.style.setProperty('--ind-x', `${box.left - navBox.left}px`);
      indicator.style.setProperty('--ind-y', `${box.top - navBox.top}px`);
      indicator.style.setProperty('--ind-w', `${active.offsetWidth}px`);
      indicator.style.setProperty('--ind-h', `${active.offsetHeight}px`);
      indicator.dataset.child = String(!!active.closest('.admin-nav-children'));
      indicator.dataset.visible = 'true';
    };
    place();
    if (!indicator.dataset.ready) {
      void indicator.offsetWidth; // chốt vị trí đầu tiên trước khi bật transition
      indicator.dataset.ready = 'true';
    }
    const observer = new ResizeObserver(place);
    observer.observe(nav);
    // Mục con của nhóm "Đào tạo" trồi lên bằng animation: đo lại khi chúng dừng hẳn.
    nav.addEventListener('animationend', place);
    return () => { observer.disconnect(); nav.removeEventListener('animationend', place); };
  }, [path, deps]);
  return <span ref={ref} className="nav-indicator" aria-hidden="true" data-visible="false" />;
}

export function Shell({ user, onLogout, onPasswordChanged }: { user: User; onLogout: () => void; onPasswordChanged: () => void }) {
  const [mobile, setMobile] = useState(() => window.matchMedia('(max-width: 800px)').matches);
  useEffect(() => {
    const media = window.matchMedia('(max-width: 800px)');
    const update = () => setMobile(media.matches);
    update(); media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  const [drawer, setDrawer] = useState(false);
  const [trainingOpen, setTrainingOpen] = useState(true);
  const location = useLocation();
  const showBell = user.role !== 'TECHNICIAN' && !location.pathname.startsWith('/student/attempts/');
  const contentRef = useReplayAnimation<HTMLElement>(location.pathname, 'route-enter');
  // Thông báo lỗi chung gắn với trang phát sinh lỗi: sang trang khác thì ẩn, không để lỗi cũ treo trên mọi màn hình.
  const [errorState, setErrorState] = useState({ message: '', path: '' });
  useEffect(() => watchRequestRecovery(() => {
    setErrorState((state) => state.message.includes(NETWORK_ERROR_MESSAGE) ? { ...state, message: '' } : state);
  }), []);
  const setError = useCallback((message: string) => setErrorState({ message, path: window.location.pathname }), []);
  const error = errorState.path === location.pathname ? errorState.message : '';
  const navigate = useNavigate();
  const nav = user.role === 'LECTURER' ? lecturerNav : user.role === 'STUDENT' ? studentNav : adminNav;
  const root = nav[0][0];
  const roleDenied = location.state?.roleDenied === true;
  const forbiddenPath = (user.role !== 'STUDENT' && /^\/student(?:\/|$)/u.test(location.pathname))
    || (user.role !== 'LECTURER' && /^\/lecturer(?:\/|$)/u.test(location.pathname));
  const titleNav = user.role === 'TECHNICIAN' ? [...adminNav, ...adminTrainingNav, ...adminWorkspaceNav] : nav;
  const title =
    titleNav.find(([path]) => location.pathname.startsWith(path))?.[1] ??
    (location.pathname === '/account/password' ? 'Đổi mật khẩu' : location.pathname.endsWith('/profile') ? 'Hồ sơ của tôi' : location.pathname.includes('/attempts/') ? 'Làm bài thi' : 'Không gian làm việc');
  function passwordChanged() {
    setCsrfToken('');
    onPasswordChanged();
    navigate('/');
  }
  async function logout() {
    try {
      await api('/auth/logout', { method: 'POST' });
    } finally {
      onLogout();
      navigate('/');
    }
  }
  return (
    <div className={`app-shell${user.role === 'TECHNICIAN' ? ' admin-shell' : ''}${user.role === 'LECTURER' ? ' lecturer-shell' : ''}${user.role === 'STUDENT' ? ' student-shell' : ''}`}>
      <aside className={drawer ? 'sidebar open' : 'sidebar'}>
        <div className="sidebar-top">
          <Brand light />
          {showBell && !mobile && <NotificationBell key={user.id} user={user} mobile={false} />}
          <button
            className="icon-button sidebar-close"
            onClick={() => setDrawer(false)}
            aria-label="Đóng menu"
          >
            <X size={20} />
          </button>
        </div>
        {user.role === 'TECHNICIAN' ? (
          <nav className="admin-nav has-indicator">
            <NavIndicator path={location.pathname} deps={trainingOpen} />
            <span className="sidebar-kicker">QUẢN TRỊ</span>
            {adminNav.map(([path, label, Icon]) => (
              <NavLink key={path} to={path} title={label} onClick={() => setDrawer(false)}>
                <Icon size={19} /><span>{label}</span>
              </NavLink>
            ))}
            <button className={`admin-nav-group${trainingOpen ? ' expanded' : ''}`} aria-expanded={trainingOpen} onClick={() => setTrainingOpen((value) => !value)}>
              <School size={19} /><span>Đào tạo</span><ChevronRight className="admin-nav-chevron" size={16} />
            </button>
            {trainingOpen && <div className="admin-nav-children">
              {adminTrainingNav.map(([path, label]) => <NavLink key={path} to={path} onClick={() => setDrawer(false)}>{label}</NavLink>)}
            </div>}
            {adminWorkspaceNav.map(([path, label, Icon]) => (
              <NavLink key={path} to={path} title={label} onClick={() => setDrawer(false)}>
                <Icon size={19} /><span>{label}</span>
              </NavLink>
            ))}
          </nav>
        ) : (
          <nav className="has-indicator">
            <NavIndicator path={location.pathname} deps={null} />
            {nav.map(([path, label, Icon]) => (
              <NavLink key={path} to={path} title={label} aria-label={label} onClick={() => setDrawer(false)}>
                <Icon size={19} /><span>{label}</span>
              </NavLink>
            ))}
          </nav>
        )}
        <div className="sidebar-theme"><ThemeToggle signedIn /></div>
        <div className="sidebar-profile">
          <Avatar user={user} />
          <div className="sidebar-identity">
            <strong title={user.displayName}>{user.displayName}</strong>
            <small>{roleLabel(user.role)}</small>
          </div>
          {user.role !== 'TECHNICIAN' && <NavLink className="sidebar-profile-link" to={`/${user.role.toLowerCase()}/profile?tab=info`} title="Xem hồ sơ của tôi" aria-label="Xem hồ sơ của tôi" onClick={() => setDrawer(false)}><UserRound size={20} /></NavLink>}
        </div>
        {user.role === 'TECHNICIAN' && <NavLink className="sidebar-password-link" to="/account/password" onClick={() => setDrawer(false)}><LockKeyhole size={18} aria-hidden="true" /> Đổi mật khẩu</NavLink>}
        <button className="sidebar-logout" onClick={logout}>
          <LogOut size={18} /> Đăng xuất
        </button>
      </aside>
      {drawer && (
        <button className="drawer-scrim" aria-label="Đóng menu" onClick={() => setDrawer(false)} />
      )}
      <section className="app-main">
        {user.role === 'TECHNICIAN' && <header className="admin-mobile-header">
          <button className="icon-button" onClick={() => setDrawer(true)} aria-label="Mở menu"><Menu size={20} /></button>
          <Brand />
          <ThemeToggle signedIn />
          <NavLink className="icon-button" to="/account/password" title="Đổi mật khẩu" aria-label="Đổi mật khẩu"><LockKeyhole size={20} aria-hidden="true" /></NavLink>
        </header>}
        <header className="topbar">
          <button
            className="icon-button menu-button"
            onClick={() => setDrawer(true)}
            aria-label="Mở menu"
          >
            <Menu size={21} />
          </button>
          <div>
            <p className="breadcrumb">ExamAI / {title}</p>
            <h1>{title}</h1>
          </div>
          <div className="topbar-tools">
            <div className="mobile-theme"><ThemeToggle signedIn /></div>
            {showBell && mobile && <NotificationBell key={user.id} user={user} mobile />}
            <Avatar user={user} small />
          </div>
        </header>
        <main className="content" ref={contentRef}>
          {roleDenied && <Notice tone="warning" onClose={() => navigate(`${location.pathname}${location.search}`, { replace: true, state: null })}>
            Bạn không có quyền truy cập trang này.
          </Notice>}
          {error && (
            <Notice tone="error" onClose={() => setError('')}>
              {error}
            </Notice>
          )}
          <Suspense fallback={<PageLoading />}>
          <Routes>
            <Route path="/" element={<Navigate to={root} replace />} />
            <Route path="/account/password" element={user.role === 'TECHNICIAN'
              ? <div className="account-profile-page"><ChangePassword role={user.role} onChanged={passwordChanged} onCancel={() => navigate(root)} /></div>
              : <Navigate to={`/${user.role.toLowerCase()}/profile?tab=security`} replace />} />
            {user.role === 'TECHNICIAN' && (
              <>
                <Route path="/admin/dashboard" element={<AdminDashboard setError={setError} />} />
                <Route
                  path="/admin/users"
                  element={<AdminUsers currentUser={user} setError={setError} />}
                />
                {/* Trang tổng hợp cũ đã tách thành các trang Đào tạo riêng. */}
                <Route path="/admin/academics" element={<Navigate to="/admin/semesters" replace />} />
                <Route path="/admin/semesters" element={<AdminSemesters setError={setError} />} />
                <Route path="/admin/subjects" element={<AdminSubjects setError={setError} />} />
                <Route path="/admin/course-sections" element={<AdminCourseSectionsPage />} />
                <Route path="/admin/course-sections/:id" element={<AdminCourseSectionDetail />} />
                <Route path="/admin/exams" element={<Exams user={user} setError={setError} />} />
                <Route path="/admin/reports" element={<Reports user={user} setError={setError} />} />
                <Route
                  path="/admin/exams/:examId"
                  element={<ExamDetail user={user} setError={setError} />}
                />
                {/* Giám sát thi đã gộp vào Kỳ thi → "Đang diễn ra". */}
                <Route path="/admin/live-exams" element={<Navigate to="/admin/exams?view=live" replace />} />
                <Route path="/admin/audit-logs" element={<AdminAuditLogs setError={setError} />} />
              </>
            )}
            {user.role === 'LECTURER' && (
              <>
                <Route
                  path="/lecturer/dashboard"
                  element={<LecturerDashboard user={user} setError={setError} />}
                />
                <Route path="/lecturer/exams" element={<Exams user={user} setError={setError} />} />
                <Route
                  path="/lecturer/exams/:examId"
                  element={<ExamDetail user={user} setError={setError} />}
                />
                <Route
                  path="/lecturer/questions"
                  element={<QuestionBank user={user} setError={setError} />}
                />
                <Route path="/lecturer/questions/new" element={<QuestionComposer setError={setError} />} />
                <Route path="/lecturer/questions/:id/edit" element={<QuestionComposer setError={setError} />} />
                <Route
                  path="/lecturer/ai-questions"
                  element={<AiQuestions setError={setError} />}
                />
                <Route path="/lecturer/classes" element={<Classes setError={setError} />} />
                <Route path="/lecturer/reports" element={<LecturerReports user={user} setError={setError} />} />
                <Route path="/lecturer/profile" element={<Profile user={user} onChanged={passwordChanged} />} />
              </>
            )}
            {user.role === 'STUDENT' && (
              <>
                <Route path="/student/exams" element={<StudentExams setError={setError} />} />
                <Route path="/student/exams/:examId" element={<StudentPreflight setError={setError} />} />
                <Route
                  path="/student/attempts/:attemptId"
                  element={<AttemptRoom setError={setError} />}
                />
                <Route path="/student/history" element={<StudentHistory setError={setError} />} />
                <Route path="/student/classes" element={<MyCourseSections />} />
                <Route path="/student/profile" element={<Profile user={user} onChanged={passwordChanged} />} />
              </>
            )}
            <Route path="*" element={<Navigate to={root} replace state={forbiddenPath ? { roleDenied: true } : null} />} />
          </Routes>
          </Suspense>
        </main>
      </section>
    </div>
  );
}
