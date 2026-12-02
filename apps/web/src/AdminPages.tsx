import { LimitedInput } from './ui';
import { SubjectPicker, fold } from './SubjectPicker';
import { AccountList, AccountDetail, type AccountTab, type AccountModal } from './AccountComponents';
import { LecturerSectionPicker } from './LecturerSectionPicker';
import { SubjectCombobox } from './SubjectCombobox';
import { FilterBar, FilterSearch, useUrlFilters } from './FilterBar';
import { scheduleModeLabel } from './format';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CalendarDays,
  ChevronRight,
  CircleAlert,
  LockKeyhole,
  Plus,
  Radio,
  RefreshCw,
  School,
  Search,
  ShieldCheck,
  Upload,
  Users,
} from 'lucide-react';
import { NavLink } from 'react-router-dom';
import { api, ApiRequestError } from './api';
import { TableExportButton } from './DataTransfer';
import { StudentImportDialog } from './StudentImport';
import {
  AdminLoading,
  Dialog,
  DialogActions,
  Empty,
  Field,
  LoadError,
  PageHeading,
  Surface,
  formatDate,
  roleLabels,
  type Classroom,
  type ErrorProp,
  type Pagination,
  type Role,
  type Subject,
  type User,
} from './admin-ui';

export type { User, Classroom, Pagination } from './admin-ui';

type DashboardData = {
  scope: { from: string; to: string };
  totals: { activeUsers: number; classes: number; liveExams: number; pausedExams?: number; alerts: number };
  roles: { role: Role; count: number }[];
  activity: { date: string; logins: number; attempts: number }[];
  exams: DashboardExam[];
};
type DashboardExam = {
  id: string;
  title: string;
  opensAt: string;
  closesAt: string;
  mode: string;
  admissionPaused?: boolean; frozenAt?: string | null;
  subject: { code: string; name: string };
  creator: { displayName: string };
  assignments: { class: { id: string; name: string } }[];
  _count: { attempts: number };
};
type AuditLog = {
  selfApproval?: boolean | null;
  id: string;
  action: string;
  entityType: string;
  entityId?: string;
  entityName?: string | null;
  createdAt: string;
  diff?: unknown;
  requestId?: string;
  actor?: { displayName: string; email: string } | null;
};

const auditActionLabels: Record<string, string> = {
  EXAM_FORCE: 'Đóng ngay, nộp hộ bài đang làm',
  EXAM_FREEZE: 'Tạm dừng kỳ thi',
  EXAM_UNFREEZE: 'Tiếp tục kỳ thi',
  EXAM_PAUSE: 'Tạm dừng cho vào thi',
  EXAM_RESUME: 'Mở lại cho vào thi',
  EXAM_DRAIN: 'Đóng kỳ thi, chờ bài đang làm',
  EXAM_DELETE: 'Xóa kỳ thi',
};
const auditActionLabel = (action: string) => auditActionLabels[action] ?? action.replaceAll('_', ' ');

/** Ngày `YYYY-MM-DD` của API là ngày theo giờ Việt Nam. */
const weekday = (date: string) =>
  new Intl.DateTimeFormat('vi-VN', { weekday: 'short', timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date(`${date}T12:00:00+07:00`));

export function AdminDashboard({ setError }: ErrorProp) {
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const load = () => {
    setLoading(true);
    setLoadError('');
    api<DashboardData>('/admin/dashboard')
      .then(setData)
      .catch((error) => {
        setLoadError(error.message);
        setError(error.message);
      })
      .finally(() => setLoading(false));
  };
  useEffect(load, [setError]);
  if (loading) return <AdminLoading />;
  if (loadError) return <LoadError message={loadError} retry={load} />;
  if (!data)
    return <Empty icon={CircleAlert} title="Không tải được tổng quan" description="Hãy thử tải lại trang hoặc kiểm tra kết nối API." />;

  const totalRoles = data.roles.reduce((sum, item) => sum + item.count, 0) || 1;
  const maxActivity = Math.max(1, ...data.activity.flatMap((item) => [item.logins, item.attempts]));
  const paused = data.totals.pausedExams ?? 0;
  return (
    <>
      <section className="dashboard-hero" data-enter>
        <div className="dashboard-hero-copy">
          <p className="dashboard-hero-kicker"><span className="live-dot" aria-hidden="true" /> Bảng điều khiển quản trị</p>
          <h2>Tổng quan</h2>
          <p>{`Hoạt động trong 7 ngày gần nhất · Cập nhật ${formatDate(data.scope.to)}.`}</p>
        </div>
        <div className="dashboard-hero-side">
          <div className="admin-quick-actions" aria-label="Thao tác nhanh">
            <NavLink className="button primary" to="/admin/exams?create=1">
              <Plus size={17} /> Tạo kỳ thi tập trung
            </NavLink>
          </div>
          <button className="button ghost hero-refresh" onClick={load}>
            <RefreshCw size={16} /> Làm mới
          </button>
        </div>
      </section>
      <div className="admin-metric-grid">
        {[
          { value: data.totals.activeUsers, label: 'Người dùng hoạt động', Icon: Users, tone: 'blue', to: '/admin/users?status=ACTIVE' },
          { value: data.totals.classes, label: 'Lớp học phần', Icon: School, tone: 'teal', to: '/admin/course-sections' },
          { value: data.totals.liveExams, label: paused ? `Kỳ thi đang diễn ra · ${paused} tạm dừng` : 'Kỳ thi đang diễn ra', Icon: Radio, tone: 'rose', to: '/admin/exams?view=live' },
          { value: data.totals.alerts, label: 'Tác vụ AI / tài liệu lỗi (7 ngày)', Icon: AlertTriangle, tone: 'amber' },
        ].map(({ value, label, Icon, tone, to }) => {
          const body = (
            <>
              <span className="admin-metric-icon">
                <Icon size={21} />
              </span>
              <div>
                <strong>{value}</strong>
                <span>{label}</span>
              </div>
            </>
          );
          return to ? (
            <NavLink className={`admin-metric ${tone}`} key={label} to={to}>
              {body}
            </NavLink>
          ) : (
            <article className={`admin-metric ${tone}`} key={label}>
              {body}
            </article>
          );
        })}
      </div>
      <Surface
        title="Kỳ thi đang diễn ra hoặc sắp bắt đầu"
        action={
          <NavLink className="admin-text-link" to="/admin/exams?view=live">
            Xem tất cả <ChevronRight size={15} />
          </NavLink>
        }
      >
        {data.exams.length ? (
          <ExamOverviewTable exams={data.exams} />
        ) : (
          <Empty
            icon={CalendarDays}
            title="Chưa có kỳ thi trong 24 giờ tới"
            description="Danh sách sẽ tự hiển thị khi có kỳ thi đã công bố trong khung thời gian này."
          />
        )}
      </Surface>
      <div className="admin-dashboard-grid">
        <Surface title="Hoạt động 7 ngày gần đây" className="admin-activity-card">
          <div className="activity-legend">
            <span className="login-key">Đăng nhập</span>
            <span className="attempt-key">Bắt đầu làm bài</span>
          </div>
          <div className="activity-chart" aria-label="Biểu đồ hoạt động 7 ngày">
            {data.activity.map((item) => (
              <div className="activity-day" key={item.date}>
                <div className="activity-bars">
                  <i
                    className="login-bar"
                    style={{ height: `${(item.logins / maxActivity) * 100}%`, minHeight: item.logins ? 2 : 0 }}
                    title={`${item.logins} lượt đăng nhập`}
                  />
                  <i
                    className="attempt-bar"
                    style={{ height: `${(item.attempts / maxActivity) * 100}%`, minHeight: item.attempts ? 2 : 0 }}
                    title={`${item.attempts} lượt làm bài`}
                  />
                </div>
                <span>{weekday(item.date)}</span>
              </div>
            ))}
          </div>
        </Surface>
        <Surface title="Phân bố người dùng hoạt động">
          <div className="role-breakdown">
            <div className="role-list">
              {(['STUDENT', 'LECTURER', 'TECHNICIAN'] as Role[]).map((role) => {
                const count = data.roles.find((item) => item.role === role)?.count || 0;
                return (
                  <div key={role}>
                    <span className={`role-dot ${role.toLowerCase()}`} /> <span>{roleLabels[role]}</span>
                    <strong>{count}</strong>
                    <small>{Math.round((count / totalRoles) * 100)}%</small>
                  </div>
                );
              })}
            </div>
          </div>
        </Surface>
      </div>
    </>
  );
}

function ExamOverviewTable({ exams }: { exams: DashboardExam[] }) {
  return (
    <div className="admin-table-wrap">
      <table className="admin-table">
        <thead>
          <tr>
            <th>Kỳ thi</th>
            <th>Môn học</th>
            <th>Lớp học phần</th>
            <th>Lịch</th>
            <th>Bắt đầu</th>
            <th>Lượt thi</th>
            <th>Trạng thái</th>
          </tr>
        </thead>
        <tbody>
          {exams.map((exam) => {
            const live = new Date(exam.opensAt) <= new Date();
            const [tone, label] = live
              ? exam.frozenAt ? ['is-frozen', 'Đang tạm dừng'] : exam.admissionPaused
                ? ['warning', 'Tạm dừng cho vào thi']
                : ['success', 'Đang diễn ra']
              : ['info', 'Sắp bắt đầu'];
            return (
              <tr key={exam.id}>
                <td>
                  <NavLink to={`/admin/exams/${exam.id}`}>
                    <strong>{exam.title}</strong>
                  </NavLink>
                  <small>{exam.creator.displayName}</small>
                </td>
                <td>{exam.subject.code}</td>
                <td>{exam.assignments.map((item) => item.class.name).join(', ') || 'Chưa giao lớp'}</td>
                <td>{scheduleModeLabel(exam.mode)}</td>
                <td>{formatDate(exam.opensAt)}</td>
                <td className="numeric">{exam._count.attempts}</td>
                <td>
                  <span className={`admin-status ${tone}`}>{label}</span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function AdminUsers({ currentUser, setError }: { currentUser: User } & ErrorProp) {
  const [users, setUsers] = useState<User[]>([]);
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [classes, setClasses] = useState<Classroom[]>([]);
  const [pagination, setPagination] = useState<Pagination>({ page: 1, pageSize: 10, total: 0, totalPages: 1 });
  const { filters, update: setFilters, active, clear, query: urlQuery, page, setPage, setQuery } = useUrlFilters({ search: '', role: '', status: '', classId: '', review: '', subjectId: '' });
  const pageSize = [10, 25, 50].includes(Number(urlQuery.get('pageSize'))) ? Number(urlQuery.get('pageSize')) : 10;
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [modal, setModal] = useState<AccountModal | null>(null);
  const [createSubjectIds, setCreateSubjectIds] = useState<string[]>([]);
  const [createdMessage, setCreatedMessage] = useState('');
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [createRole, setCreateRole] = useState<Role>('STUDENT');
  const [importOpen, setImportOpen] = useState(false);
  const [formError, setFormError] = useState('');
  const [busy, setBusy] = useState(false);
  const sequence = useRef(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedSnapshot, setSelectedSnapshot] = useState<User | null>(null);
  const [detail, setDetail] = useState<User | null>(null);
  const [detailError, setDetailError] = useState('');
  const [detailRevision, setDetailRevision] = useState(0);
  const [modalUser, setModalUser] = useState<User | null>(null);
  const [newSectionIds, setNewSectionIds] = useState<string[]>([]);
  const [subjectIds, setSubjectIds] = useState<string[]>([]);
  const [bulkUsers, setBulkUsers] = useState<User[]>([]);
  const selectionKey = JSON.stringify([filters, page, pageSize]);
  const [selection, setSelection] = useState({ key: '', ids: [] as string[] });
  useEffect(() => setSelection({ key: selectionKey, ids: [] }), [selectionKey]);
  const checked = selection.key === selectionKey ? selection.ids.filter((id) => users.some((user) => user.id === id)) : [];
  const selected = (detail?.id === selectedId ? detail : null)
    ?? users.find((user) => user.id === selectedId) ?? (selectedSnapshot?.id === selectedId ? selectedSnapshot : null);
  useEffect(() => {
    if (!selectedId) return;
    let current = true;
    setDetailError('');
    api<User>(`/users/${selectedId}/detail`).then((account) => {
      if (current) setDetail(account);
    }).catch((error: Error) => {
      if (current) setDetailError(error.message);
    });
    return () => { current = false; };
  }, [selectedId, detailRevision]);
  const [loaded, setLoaded] = useState(false);
  const [catalogError, setCatalogError] = useState('');
  const loadCatalog = useCallback(() => {
    setCatalogError('');
    setCatalogLoading(true);
    return Promise.all([
      api<{ items: Classroom[] }>('/classes'),
      api<{ items: Subject[] }>('/subjects'),
    ])
      .then(([c, s]) => {
        setClasses(c.items);
        setSubjects(s.items);
      })
      .catch((error) => setCatalogError(error.message)).finally(() => setCatalogLoading(false));
  }, []);
  useEffect(() => {
    void loadCatalog();
  }, [loadCatalog]);
  const [mobileDetailOpen, setMobileDetailOpen] = useState(() => urlQuery.get('tab') === 'training');
  const accountTab: AccountTab = urlQuery.get('tab') === 'training' ? 'training' : urlQuery.get('tab') === 'security' ? 'security' : 'general';
  const setAccountTab = (tab: AccountTab) => setQuery((current) => {
    const next = new URLSearchParams(current);
    if (tab === 'general') next.delete('tab');
    else next.set('tab', tab);
    return next;
  }, { replace: true });
  const load = useCallback((preserveSelection = false, signal?: AbortSignal) => {
    const request = ++sequence.current;
    const query = new URLSearchParams({ ...filters, view: 'summary', page: String(page), pageSize: String(pageSize) });
    setLoading(true);
    setLoadError('');
    return api<{ items: User[]; pagination: Pagination }>(`/users?${query}`, { signal })
      .then((userResult) => {
        if (signal?.aborted || request !== sequence.current) return;
        setUsers(userResult.items);
        setLoaded(true);
        setSelectedId((current) => (current && (preserveSelection || userResult.items.some((item) => item.id === current)) ? current : userResult.items[0]?.id ?? null));
        setPagination(userResult.pagination);
      })
      .catch((error) => {
        if (!signal?.aborted && request === sequence.current) setLoadError(error.message);
      })
      .finally(() => {
        if (!signal?.aborted && request === sequence.current) setLoading(false);
      });
  }, [filters, page, pageSize]);
  const latestLoad = useRef(load);
  latestLoad.current = load;
  useEffect(() => {
    const controller = new AbortController();
    void load(false, controller.signal);
    return () => controller.abort();
  }, [load]);
  useEffect(() => {
    if (urlQuery.get('create') !== '1') return;
    setCreateRole('STUDENT');
    setModal('create');
    setQuery(
      (current) => {
        const next = new URLSearchParams(current);
        next.delete('create');
        return next;
      },
      { replace: true },
    );
  }, [urlQuery, setQuery]);
  const save = async (path: string, options: RequestInit) => {
    if (busy) return;
    const target = modal ? modalUser : selected;
    setBusy(true);
    setFormError('');
    try {
      const updated = await api<User & { reviewDisabled?: boolean }>(path, options);
      if (path === '/users') setCreatedMessage(`Đã tạo ${updated.role === 'LECTURER' ? 'giảng viên' : 'sinh viên'} ${updated.displayName}${updated.subjectCount ? ` · gán ${updated.subjectCount} môn` : ''}`);
      else if (updated.reviewDisabled) setCreatedMessage('Đã lưu môn phụ trách và tự tắt quyền duyệt vì giảng viên không còn môn.');
      else if (path.endsWith('/profile')) setCreatedMessage('Đã lưu mã sinh viên.');
      else if (modal === 'review') setCreatedMessage(`Đã thu quyền duyệt của ${target?.displayName}`);
      else if (updated.canReviewQuestions && target && !target.canReviewQuestions) setCreatedMessage(`Đã cấp quyền duyệt cho ${target.displayName}`);
      else if (modal === 'subjects') setCreatedMessage('Đã lưu môn phụ trách.');
      else if (modal === 'sections') setCreatedMessage('Đã gán lớp học phần.');
      else if (modal === 'classes') setCreatedMessage('Đã thêm sinh viên vào lớp.');
      if (target && updated?.id === target.id && updated.displayName) {
        // Mutation responses may omit memberships/assignments. Preserve them until refresh.
        setSelectedSnapshot((current) => (current?.id === target.id ? { ...current, ...updated } : current));
        setUsers((current) => current.map((item) => (item.id === target.id ? { ...item, ...updated } : item)));
        setDetail((current) => current?.id === updated.id ? { ...current, ...updated } : current);
      }
      if (path === '/users' && updated?.id) {
        setSelectedId(updated.id);
        setSelectedSnapshot(updated);
      }
      setModal(null);
      setDetailRevision((revision) => revision + 1);
      await Promise.all([latestLoad.current(true), ...(modal === 'sections' ? [loadCatalog()] : [])]);
    } catch (error) {
      if (error instanceof ApiRequestError && error.code === 'CANCELLED') return;
      setFormError((error as Error).message);
      if (!modal) setError((error as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const open = (nextModal: AccountModal, user?: User) => {
    if (busy) return;
    setFormError('');
    setModalUser(user ?? null);
    setNewSectionIds([]);
    setSubjectIds(user?.subjectAssignments?.map(({ subject }) => subject.id) ?? []);
    setBulkUsers(user ? [user] : users.filter(({ id }) => checked.includes(id)));
    if (nextModal === 'create') { setCreateRole('STUDENT'); setCreateSubjectIds([]); }
    setModal(nextModal);
  };
  const saveBulk = async (action: 'review' | 'subjects' | 'classes', targets: User[], data: object) => {
    if (busy) return;
    setBusy(true);
    setFormError('');
    try {
      const { updated, skipped } = await api<{ updated: number; skipped: { id: string; reason: string }[] }>(
        `/users/bulk/${action}`, { method: 'POST', body: JSON.stringify({ ...data, userIds: targets.map(({ id }) => id) }) },
      );
      const result = action === 'review'
        ? `Đã ${'canReviewQuestions' in data && data.canReviewQuestions ? 'cấp quyền duyệt cho' : 'thu quyền duyệt của'} ${updated} giảng viên`
        : action === 'subjects' ? `Đã thêm môn phụ trách cho ${updated} giảng viên` : `Đã thêm ${updated} sinh viên vào lớp`;
      const reasons = new Map<string, number>();
      for (const { reason } of skipped) reasons.set(reason, (reasons.get(reason) ?? 0) + 1);
      const summary = [...reasons].map(([reason, count]) =>
        reason === 'Giảng viên chưa có môn phụ trách' ? `bỏ qua ${count} người chưa có môn` : `bỏ qua ${count} · ${reason}`,
      );
      setCreatedMessage([result, ...summary].join(', '));
      setModal(null);
      setSelection({ key: selectionKey, ids: [] });
      setDetailRevision((revision) => revision + 1);
      await latestLoad.current(true);
    } catch (error) {
      if (error instanceof ApiRequestError && error.code === 'CANCELLED') return;
      setFormError((error as Error).message);
      if (!modal) setError((error as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const checkedUsers = users.filter(({ id }) => checked.includes(id));
  const selectedSections = selected
    ? classes.filter((item) =>
        selected.role === 'LECTURER'
          ? selected.lecturedClasses?.some((section) => section.id === item.id)
          : selected.memberships?.some((membership) => membership.class.id === item.id),
      )
    : [];
  const classesByTerm = [...classes.reduce((groups, item) => groups.set(item.term, [...(groups.get(item.term) ?? []), item]), new Map<string, Classroom[]>()).entries()];

  return (
    <>
      <PageHeading
        title="Quản lý tài khoản"
        description="Quản lý danh tính, quyền truy cập, hồ sơ sinh viên và phân công môn của giảng viên."
        action={
          <div className="toolbar-actions">
            <button type="button" className="button secondary" onClick={() => setImportOpen(true)}><Upload size={16} aria-hidden="true" /> Nhập danh sách</button>
            <TableExportButton title="Xuất danh sách tài khoản" fallbackName="danh-sach" path={(format) => `/users/export?${new URLSearchParams({ format, ...filters })}`} />
            <button className="button primary" onClick={() => open('create')}>
              <Plus size={17} /> Thêm tài khoản
            </button>
          </div>
        }
      />
      {importOpen && <StudentImportDialog subjectsLoading={catalogLoading} subjectsError={catalogError} subjects={subjects} sections={classes} onClose={() => setImportOpen(false)} onImported={() => void load()} />}
      {createdMessage && <p role="status">{createdMessage}</p>}
      <Surface>
        <FilterBar className="admin-filters account-filters" active={active} onClear={() => { clear(); setMobileDetailOpen(false); }}>
          <label className="admin-search">
            <Search size={17} />
            <FilterSearch
              aria-label="Tìm theo họ tên hoặc email"
              placeholder="Tìm theo họ tên hoặc email"
              value={filters.search}
              onValue={(search) => setFilters({ ...filters, search })}
            />
          </label>
          <select
            aria-label="Lọc theo vai trò"
            value={filters.role}
            onChange={(e) => {
              setFilters({ ...filters, role: e.target.value, classId: '', subjectId: '', review: '' });
              setMobileDetailOpen(false);
            }}
          >
            <option value="">Tất cả vai trò</option>
            <option value="TECHNICIAN">Kỹ thuật viên</option>
            <option value="LECTURER">Giảng viên</option>
            <option value="STUDENT">Sinh viên</option>
          </select>
          {filters.role === 'LECTURER' && <>
            <select aria-label="Quyền duyệt" value={filters.review} onChange={(event) => setFilters({ ...filters, review: event.target.value })}>
              <option value="">Tất cả quyền duyệt</option>
              <option value="on">Có quyền duyệt</option>
              <option value="off">Chưa cấp quyền duyệt</option>
              <option value="nosubj">Chưa có môn phụ trách</option>
            </select>
            <SubjectCombobox hideLabel ariaLabel="Môn phụ trách" allLabel="Tất cả môn" subjects={subjects}
              value={filters.subjectId} onChange={(subjectId) => setFilters({ ...filters, subjectId })} />
          </>}
          <select
            aria-label="Lọc theo trạng thái"
            value={filters.status}
            onChange={(e) => {
              setFilters({ ...filters, status: e.target.value });
              setMobileDetailOpen(false);
            }}
          >
            <option value="">Tất cả trạng thái</option>
            <option value="ACTIVE">Hoạt động</option>
            <option value="LOCKED">Đã khóa</option>
          </select>
          {filters.role === 'STUDENT' && <select
            aria-label="Lọc theo lớp"
            value={filters.classId}
            onChange={(e) => {
              setFilters({ ...filters, classId: e.target.value });
              setMobileDetailOpen(false);
            }}
          >
            <option value="">Tất cả lớp học phần</option>
            {classesByTerm.map(([term, items]) => (
              <optgroup label={term} key={term}>
                {items.map((item) => (
                  <option value={item.id} key={item.id}>
                    {item.code} · {item.name}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>}
        </FilterBar>
        {loadError && <LoadError message={loadError} retry={() => void load()} />}
        {catalogError && <LoadError message={catalogError} retry={() => void loadCatalog()} />}
        {loading && !loaded ? (
          <div className="admin-inline-loading">
            <span className="skeleton-block table" />
          </div>
        ) : (
          <div aria-busy={loading} className={`admin-account-layout${mobileDetailOpen ? ' mobile-detail-open' : ''}`}>
            <AccountList
              users={users}
              role={filters.role}
              checked={checked}
              onCheck={(ids) => setSelection({ key: selectionKey, ids })}
              busy={busy || loading}
              bulkActions={checked.length > 0 && <div className="account-bulk-actions">
                <strong>Đã chọn {checked.length} {filters.role === 'LECTURER' ? 'giảng viên' : 'sinh viên'}</strong>
                {filters.role === 'LECTURER' && <>
                  <button className="button primary small" disabled={busy || loading} onClick={() => void saveBulk('review', checkedUsers, { canReviewQuestions: true })}>Cấp quyền duyệt</button>
                  <button className="button secondary small" disabled={busy || loading} onClick={() => open('bulk-review')}>Thu quyền duyệt</button>
                  <button className="button secondary small" disabled={busy || loading} onClick={() => open('bulk-subjects')}>Thêm môn…</button>
                </>}
                {filters.role === 'STUDENT' && <button className="button primary small" disabled={busy || loading} onClick={() => open('classes')}>Thêm vào lớp…</button>}
                <button className="button secondary small" disabled={busy || loading} onClick={() => setSelection({ key: selectionKey, ids: [] })}>Bỏ chọn</button>
              </div>}
              selected={selected}
              pagination={pagination}
              page={page}
              pageSize={pageSize}
              setPage={setPage}
              onPageSize={(size) =>
                setQuery((current) => {
                  const next = new URLSearchParams(current);
                  next.set('pageSize', String(size));
                  next.delete('page');
                  return next;
                })
              }
              onSelect={(user) => {
                setSelectedId(user.id);
                setSelectedSnapshot(user);
                if (user.role === 'TECHNICIAN' && accountTab === 'training') setAccountTab('general');
                setMobileDetailOpen(true);
              }}
            />
            {!selected && (
              <div className="account-detail">
                <Empty icon={Users} title="Chọn một tài khoản để xem chi tiết" description="Chọn tài khoản trong danh sách bên cạnh." />
              </div>
            )}
            {selected && (
              <AccountDetail
                selected={selected}
                selectedSections={selectedSections}
                currentUser={currentUser}
                accountTab={accountTab}
                setAccountTab={setAccountTab}
                setMobileDetailOpen={setMobileDetailOpen}
                open={open}
                save={save}
                busy={busy}
                detailLoading={detail?.id !== selected.id && !detailError}
                detailError={detailError}
              />
            )}
          </div>
        )}
      </Surface>
      {modal === 'create' && (
        <Dialog title="Thêm tài khoản" onClose={() => setModal(null)}>
          <form
            className="admin-form"
            onSubmit={(event) => {
              event.preventDefault();
              const formData = new FormData(event.currentTarget);
              const subjectIds = formData.getAll('subjectIds').map(String);
              const data = { ...Object.fromEntries([...formData.entries()].filter(([key, value]) => key !== 'subjectIds' && String(value).trim() !== '')), ...(createRole === 'LECTURER' && subjectIds.length ? { subjectIds } : {}) };
              void save('/users', { method: 'POST', body: JSON.stringify(data) });
            }}
          >
            <Field label="Họ tên">
              <LimitedInput maxLength={120} name="displayName" minLength={2} required />
            </Field>
            <Field label="Email">
              <LimitedInput maxLength={254} name="email" type="email" required />
            </Field>
            <Field label="Mật khẩu khởi tạo">
              <input name="password" type="password" minLength={8} autoComplete="new-password" required />
            </Field>
            <Field label="Vai trò">
              <select name="role" value={createRole} onChange={(event) => { setCreateRole(event.target.value as Role); setCreateSubjectIds([]); }}>
                <option value="STUDENT">Thí sinh</option>
                <option value="LECTURER">Giảng viên</option>
              </select>
            </Field>
            {createRole === 'LECTURER' && <div className="subject-reveal"><SubjectPicker name="subjectIds" subjects={subjects} value={createSubjectIds} onChange={setCreateSubjectIds} loading={catalogLoading} disabled={busy} label="Môn phụ trách (không bắt buộc)" hint="Tài khoản → chọn giảng viên → tab Đào tạo." />{catalogError && <p role="alert">{catalogError}</p>}</div>}
            {createRole === 'STUDENT' && (
              <>
                <Field label="Mã sinh viên (không bắt buộc)">
                  <LimitedInput maxLength={50} name="studentCode" minLength={2} placeholder="SV26AI001" />
                </Field>
                <p className="admin-form-note">Thêm lớp học phần trong tab Đào tạo của tài khoản.</p>
              </>
            )}
            {formError && <p className="transfer-error" role="alert">{formError}</p>}
            <DialogActions onCancel={() => setModal(null)} submit={createRole === 'LECTURER' ? 'Tạo giảng viên' : 'Tạo sinh viên'} disabled={busy} />
          </form>
        </Dialog>
      )}
      {modal === 'reset' && modalUser && (
        <Dialog title="Đặt lại mật khẩu" onClose={() => setModal(null)}>
          <form
            className="admin-form"
            onSubmit={(event) => {
              event.preventDefault();
              void save(`/users/${modalUser.id}/reset-password`, {
                method: 'POST',
                body: JSON.stringify(Object.fromEntries(new FormData(event.currentTarget))),
              });
            }}
          >
            <p className="admin-form-note">
              Đặt lại mật khẩu cho {modalUser.displayName} ({modalUser.email}). Tất cả phiên đăng nhập của tài khoản này sẽ kết thúc.
            </p>
            <Field label="Mật khẩu xác thực của Kỹ thuật viên">
              <input name="currentPassword" type="password" autoComplete="current-password" required />
            </Field>
            <Field label="Mật khẩu mới của tài khoản">
              <input name="newPassword" type="password" autoComplete="new-password" minLength={8} required />
            </Field>
            {formError && <p role="alert">{formError}</p>}
            <DialogActions onCancel={() => setModal(null)} submit="Xác nhận đặt lại" disabled={busy} />
          </form>
        </Dialog>
      )}
      {modal === 'edit' && modalUser && (
        <Dialog title="Chỉnh sửa tài khoản" onClose={() => setModal(null)}>
          <form className="admin-form" onSubmit={(event) => {
            event.preventDefault();
            const displayName = new FormData(event.currentTarget).get('displayName');
            void save(`/users/${modalUser.id}`, { method: 'PATCH', body: JSON.stringify({ displayName }) });
          }}>
            <Field label="Họ tên">
              <LimitedInput maxLength={120} name="displayName" defaultValue={modalUser.displayName} minLength={2} required />
            </Field>
            {formError && <p role="alert">{formError}</p>}
            <DialogActions onCancel={() => setModal(null)} submit="Lưu thay đổi" disabled={busy} />
          </form>
        </Dialog>
      )}
      {(modal === 'subjects' || modal === 'bulk-subjects') && (
        <Dialog title={modalUser ? `Môn phụ trách của ${modalUser.displayName}` : 'Thêm môn phụ trách'} onClose={() => setModal(null)}>
          <form className="admin-form" onSubmit={(event) => {
            event.preventDefault();
            if (modalUser) void save(`/users/${modalUser.id}/subjects`, {
              method: 'PUT', body: JSON.stringify({ subjectIds }),
            });
            else void saveBulk('subjects', bulkUsers, { subjectIds });
          }}>
            <SubjectPicker subjects={subjects} value={subjectIds} onChange={setSubjectIds} loading={catalogLoading} disabled={busy}
              label="Môn phụ trách"
              hint={modalUser ? 'Nếu môn có lớp đang phụ trách, hãy chuyển lớp sang giảng viên khác trước khi bỏ môn.' : 'Các môn đã phân công được giữ nguyên.'} />
            {catalogError && <p role="alert">{catalogError}</p>}
            {modalUser?.canReviewQuestions && !subjectIds.length && <p className="admin-form-note">Lưu danh sách trống sẽ tự tắt quyền duyệt.</p>}
            {formError && <p role="alert">{formError}</p>}
            <DialogActions onCancel={() => setModal(null)} submit={modalUser ? 'Lưu phân công' : 'Thêm môn'}
              disabled={busy || catalogLoading || Boolean(catalogError) || (!modalUser && !subjectIds.length)} />
          </form>
        </Dialog>
      )}
      {modal === 'sections' && modalUser && (
        <Dialog title={`Gán thêm lớp cho ${modalUser.displayName}`} onClose={() => setModal(null)}>
          <form className="admin-form" onSubmit={(event) => {
            event.preventDefault();
            if (newSectionIds.length) void save(`/users/${modalUser.id}/course-sections`, {
              method: 'POST', body: JSON.stringify({ sectionIds: newSectionIds }),
            });
          }}>
            <LecturerSectionPicker lecturer={modalUser} classes={classes} selected={newSectionIds} onChange={setNewSectionIds} />
            {formError && <p role="alert">{formError}</p>}
            <DialogActions onCancel={() => setModal(null)} submit="Gán thêm lớp" disabled={busy || !newSectionIds.length} />
          </form>
        </Dialog>
      )}
      {modal === 'classes' && (
        <Dialog title={modalUser ? `Thêm ${modalUser.displayName} vào lớp` : 'Thêm sinh viên vào lớp'} onClose={() => setModal(null)}>
          <form className="admin-form" onSubmit={(event) => {
            event.preventDefault();
            if (!newSectionIds.length) return;
            if (modalUser && newSectionIds.length === 1) {
              void save(`/course-sections/${newSectionIds[0]}/enrollments`, {
                method: 'PUT', body: JSON.stringify({ studentId: modalUser.id, status: 'ENROLLED' }),
              });
            } else void saveBulk('classes', bulkUsers, { classIds: newSectionIds });
          }}>
            <AccountClassPicker classes={classes.filter((section) => !modalUser?.memberships?.some(({ class: item }) => item.id === section.id))}
              ids={newSectionIds} onChange={setNewSectionIds} disabled={busy} />
            {formError && <p role="alert">{formError}</p>}
            <DialogActions onCancel={() => setModal(null)} submit="Thêm vào lớp" disabled={busy || !newSectionIds.length} />
          </form>
        </Dialog>
      )}
      {(modal === 'review' || modal === 'bulk-review') && (
        <Dialog title="Thu quyền duyệt câu hỏi?" onClose={() => setModal(null)}>
          <form className="admin-form" onSubmit={(event) => {
            event.preventDefault();
            if (modalUser) void save(`/users/${modalUser.id}`, { method: 'PATCH', body: JSON.stringify({ canReviewQuestions: false }) });
            else void saveBulk('review', bulkUsers, { canReviewQuestions: false });
          }}>
            <p>{modalUser ? modalUser.displayName : 'Các giảng viên được chọn'} sẽ không duyệt được câu hỏi mới. Câu hỏi đã duyệt giữ nguyên.</p>
            {!modalUser && <ul>{bulkUsers.map(({ id, displayName }) => <li key={id}>{displayName}</li>)}</ul>}
            {formError && <p role="alert">{formError}</p>}
            <DialogActions onCancel={() => setModal(null)} submit="Thu quyền duyệt" disabled={busy} />
          </form>
        </Dialog>
      )}
      {busy && (
        <div className="admin-form-error" role="status">
          Đang lưu thay đổi…
        </div>
      )}
      {modal === 'lock' && modalUser && (
        <Dialog title="Xác nhận khóa tài khoản" onClose={() => setModal(null)}>
          <div className="admin-confirm">
            <span className="confirm-icon">
              <LockKeyhole size={22} />
            </span>
            <p>
              Tài khoản <strong>{modalUser.displayName}</strong> ({modalUser.email}) sẽ bị đăng xuất và không thể truy cập hệ thống cho đến khi được mở khóa.
            </p>
          </div>
          {formError && <p role="alert">{formError}</p>}
          <div className="admin-dialog-actions">
            <button className="button secondary" onClick={() => setModal(null)}>
              Hủy
            </button>
            <button
              className="button danger"
              disabled={busy}
              onClick={() => void save(`/users/${modalUser.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'LOCKED' }) })}
            >
              Khóa tài khoản
            </button>
          </div>
        </Dialog>
      )}
    </>
  );
}

function AccountClassPicker({ classes, ids, onChange, disabled }: {
  classes: Classroom[];
  ids: string[];
  onChange: (ids: string[]) => void;
  disabled: boolean;
}) {
  const [search, setSearch] = useState('');
  const visible = classes.filter((item) => fold(`${item.code ?? ''} ${item.name} ${item.subject.name} ${item.term}`).includes(fold(search)));
  return <fieldset className="admin-form" disabled={disabled}>
    <legend>Lớp học phần</legend>
    <Field label="Tìm lớp học phần">
      <input type="search" value={search} onChange={(event) => setSearch(event.target.value)} />
    </Field>
    <div className="admin-choice-list">
      {visible.map((item) => <label key={item.id} className="admin-check">
        <input type="checkbox" checked={ids.includes(item.id)} disabled={ids.length >= 50 && !ids.includes(item.id)}
          onChange={(event) => onChange(event.target.checked ? [...ids, item.id] : ids.filter((id) => id !== item.id))} />
        <span><strong>{item.code} · {item.name}</strong><small>{item.subject.name} · {item.term}</small></span>
      </label>)}
      {!visible.length && <p>Không có lớp học phần phù hợp.</p>}
    </div>
    <p className="admin-form-note">Đã chọn {ids.length} lớp</p>
  </fieldset>;
}

export function AdminAuditLogs({ setError }: ErrorProp) {
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [actions, setActions] = useState<string[]>([]);
  const [pagination, setPagination] = useState<Pagination>({ page: 1, pageSize: 50, total: 0, totalPages: 1 });
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const { filters, update, active, clear, page, setPage } = useUrlFilters({ search: '', action: '', from: '', to: '', selfApproval: '' });
  const sequence = useRef(0);
  const load = useCallback(() => {
    const request = ++sequence.current;
    if (filters.from && filters.to && filters.from > filters.to) {
      setLoading(false);
      setLoadError('Từ ngày phải trước hoặc bằng Đến ngày');
      return;
    }
    setLoading(true);
    setLoadError('');
    const query = new URLSearchParams({ ...Object.fromEntries(Object.entries(filters).filter(([, value]) => value)), page: String(page), pageSize: '50' });
    api<{ items: AuditLog[]; actions: string[]; pagination: Pagination }>(`/audit?${query}`)
      .then((result) => {
        if (request !== sequence.current) return;
        setLogs(result.items);
        setActions(result.actions);
        setPagination(result.pagination);
      })
      .catch((error) => {
        if (request !== sequence.current) return;
        setLoadError(error.message);
        setError(error.message);
      })
      .finally(() => {
        if (request === sequence.current) setLoading(false);
      });
  }, [filters, page, setError]);
  useEffect(load, [load]);
  return (
    <>
      <PageHeading
        title="Nhật ký hệ thống"
        description="Truy vết thao tác quản trị và các sự kiện quan trọng."
        action={
          <button className="button secondary" onClick={load}>
            <RefreshCw size={16} /> Làm mới
          </button>
        }
      />
      <div className="audit-layout">
        <Surface>
          <FilterBar className="admin-filters audit-filters" active={active} onClear={clear}>
            <label className="admin-search">
              <Search size={17} />
              <FilterSearch
                aria-label="Tìm trong nhật ký"
                placeholder="Người thực hiện, hoạt động, đối tượng hoặc tên kỳ thi"
                value={filters.search}
                onValue={(search) => update({ ...filters, search })}
              />
            </label>
            <select aria-label="Loại hoạt động" value={filters.action} onChange={(e) => update({ ...filters, action: e.target.value })}>
              <option value="">Tất cả hoạt động</option>
              {actions.map((item) => (
                <option key={item} value={item}>
                  {auditActionLabel(item)}
                </option>
              ))}
            </select>
            <select aria-label="Tự duyệt câu hỏi" value={filters.selfApproval} onChange={(e) => update({ ...filters, selfApproval: e.target.value })}>
              <option value="">Mọi lượt duyệt</option>
              <option value="true">Tác giả tự duyệt</option>
              <option value="false">Người khác duyệt</option>
            </select>
            <label className="audit-date">
              Từ ngày
              <input type="date" aria-label="Từ ngày" value={filters.from} max={filters.to || undefined} onChange={(e) => update({ ...filters, from: e.target.value })} />
            </label>
            <label className="audit-date">
              Đến ngày
              <input type="date" aria-label="Đến ngày" value={filters.to} min={filters.from || undefined} onChange={(e) => update({ ...filters, to: e.target.value })} />
            </label>
          </FilterBar>
          {loadError ? (
            <LoadError message={loadError} retry={load} />
          ) : loading && !logs.length ? (
            <AdminLoading />
          ) : logs.length ? (
            <div className="admin-table-wrap" aria-busy={loading}>
              <table className="admin-table">
                <thead>
                  <tr>
                    <th>Thời gian</th>
                    <th>Người thực hiện</th>
                    <th>Hoạt động</th>
                    <th>Đối tượng</th>
                    <th>Mã yêu cầu</th>
                  </tr>
                </thead>
                <tbody>
                  {logs.map((item) => (
                    <tr key={item.id}>
                      <td>{formatDate(item.createdAt)}</td>
                      <td>
                        <strong>{item.actor?.displayName || 'Hệ thống'}</strong>
                        <small>{item.actor?.email || 'Tự động'}</small>
                      </td>
                      <td>{auditActionLabel(item.action)}{item.selfApproval === true && <small>Tác giả tự duyệt</small>}</td>
                      <td>
                        {item.entityType}
                        {item.entityName ? ` · ${item.entityName}` : ''}
                        {(item.entityId || item.diff != null) && (
                          <details>
                            <summary>Chi tiết kỹ thuật</summary>
                            {item.entityId && (
                              <>
                                <code>ID: {item.entityId}</code>
                                <br />
                              </>
                            )}
                            <code>Hành động: {item.action}</code>
                            {item.diff != null && <pre className="audit-diff">{JSON.stringify(item.diff, null, 2)}</pre>}
                          </details>
                        )}
                      </td>
                      <td>
                        <code style={{ overflowWrap: 'anywhere' }}>{item.requestId || 'Không có'}</code>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty icon={ShieldCheck} title="Chưa có bản ghi phù hợp" description="Đổi bộ lọc hoặc khoảng thời gian để xem bản ghi khác." />
          )}
          <div className="section-pagination">
            <button className="button secondary small" disabled={loading || pagination.page <= 1} onClick={() => setPage(pagination.page - 1)}>
              Trước
            </button>
            <span>
              Trang {pagination.page}/{pagination.totalPages}
            </span>
            <button className="button secondary small" disabled={loading || pagination.page >= pagination.totalPages} onClick={() => setPage(pagination.page + 1)}>
              Sau
            </button>
          </div>
        </Surface>
        <aside className="audit-summary">
          <Surface title="Thống kê nhanh">
            <dl>
              <div>
                <dt>Kết quả lọc</dt>
                <dd>{pagination.total}</dd>
              </div>
              <div>
                <dt>Trên trang này</dt>
                <dd>{logs.length}</dd>
              </div>
              <div>
                <dt>Loại hoạt động</dt>
                <dd>{actions.length}</dd>
              </div>
            </dl>
          </Surface>
          <Surface title="Phạm vi dữ liệu">
            <p className="admin-form-note">
              Danh sách chỉ hiển thị dữ liệu audit do backend ghi nhận. Không chứa mật khẩu, token hoặc đáp án bài thi. Ngày lọc tính theo giờ Việt Nam.
            </p>
          </Surface>
        </aside>
      </div>
    </>
  );
}
