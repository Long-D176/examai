import { useEffect, useRef, type ReactNode } from 'react';
import {
  FileClock,
  ChevronLeft,
  ChevronRight,
  LockKeyhole,
  Pencil,
  RefreshCw,
  UnlockKeyhole,
  Users,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { LimitedInput } from './ui';
import { Field, type User, type Classroom, type Pagination } from './admin-ui';
import { accountInitials } from './account-initials';
import './account-roles.css';
const roleLabels = { TECHNICIAN: 'Kỹ thuật viên', LECTURER: 'Giảng viên', STUDENT: 'Sinh viên' };
function Empty({
  icon: Icon = FileClock,
  title,
  description,
}: {
  icon?: typeof FileClock;
  title: string;
  description: string;
}) {
  return (
    <div className="admin-empty">
      <Icon size={28} aria-hidden="true" />
      <strong>{title}</strong>
      <span>{description}</span>
    </div>
  );
}

type ListProps = {
  users: User[];
  selected: User | null;
  pagination: Pagination;
  page: number;
  pageSize: number;
  setPage: (page: number) => void;
  onPageSize: (size: number) => void;
  onSelect: (user: User) => void;
};
export function AccountList({
  users,
  selected,
  pagination,
  page,
  pageSize,
  setPage,
  onPageSize,
  onSelect,
  role,
  checked,
  onCheck,
  bulkActions,
  busy,
}: ListProps & {
  role: string;
  checked: string[];
  onCheck: (ids: string[]) => void;
  bulkActions: ReactNode;
  busy: boolean;
}) {
  const selectable = role === 'LECTURER' || role === 'STUDENT';
  const allChecked = users.length > 0 && checked.length === users.length;
  const selectAll = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (selectAll.current) selectAll.current.indeterminate = checked.length > 0 && !allChecked;
  }, [allChecked, checked.length]);
  return (
    <section className="account-master" aria-label="Danh sách tài khoản">
      <header>
        <div>
          <h3>Danh sách tài khoản</h3>
          <span>{pagination.total} tài khoản{!role && ' · lọc theo một vai trò (Giảng viên, Sinh viên) để chọn nhiều'}</span>
        </div>
        {selectable && users.length > 0 && (
          <label className="account-selection">
            <input ref={selectAll} type="checkbox" checked={allChecked} disabled={busy} onChange={() => onCheck(allChecked ? [] : users.map(({ id }) => id))} />
            Chọn tất cả trên trang
          </label>
        )}
      </header>
      {bulkActions}
      <div className="account-list">
        {!users.length && (
          <Empty
            icon={Users}
            title="Không tìm thấy tài khoản"
            description="Thử thay đổi bộ lọc hoặc thêm tài khoản mới."
          />
        )}
        {users.map((user) => (
          <div className={selectable ? 'account-selectable-row' : 'account-row'} key={user.id}>
          {selectable && <label className="account-row-check">
            <input type="checkbox" aria-label={`Chọn ${user.displayName}`} checked={checked.includes(user.id)} disabled={busy} onChange={(event) =>
              onCheck(event.target.checked ? [...checked, user.id] : checked.filter((id) => id !== user.id))
            } />
          </label>}
          <button
            className={`account-list-item${selected?.id === user.id ? ' active' : ''}`}
            onClick={() => {
              onSelect(user);
            }}
            aria-current={selected?.id === user.id ? 'true' : undefined}
          >
            <span className="account-initials">{accountInitials(user.displayName)}</span>
            <span className="account-list-identity">
              <strong>{user.displayName}</strong>
              <small>{user.email}</small>
            </span>
            <span className="account-row-meta">
              {!selectable && <span className={`admin-role ${user.role.toLowerCase()}`}>{roleLabels[user.role]}</span>}
              {role === 'LECTURER' && <span>{user.subjectCount ? `${user.subjectCount} môn · ${user.sectionCount ?? 0} lớp` : 'Chưa có môn'}</span>}
              {role === 'LECTURER' && user.canReviewQuestions && <span className="admin-status success">✓ Duyệt</span>}
              {role === 'STUDENT' && <span>{user.studentCode || 'Chưa có mã SV'} · {user.sectionCount ?? 0} lớp</span>}
              {user.status === 'LOCKED' && <span className="account-state locked">Đã khóa</span>}
            </span>
          </button>
          </div>
        ))}
      </div>
      <AccountPagination
        pagination={pagination}
        users={users}
        page={page}
        pageSize={pageSize}
        setPage={setPage}
        onPageSize={onPageSize}
      />
    </section>
  );
}
export function AccountPagination({
  users,
  pagination,
  page,
  pageSize,
  setPage,
  onPageSize,
}: Omit<ListProps, 'selected' | 'onSelect'>) {
  return (
    <footer className="account-master-footer">
      <span>
        Trang {pagination.page} / {Math.max(1, pagination.totalPages)}
      </span>
      <select
        aria-label="Số tài khoản mỗi trang"
        value={pageSize}
        onChange={(event) => onPageSize(Number(event.target.value))}
      >
        {[10, 25, 50].map((size) => (
          <option key={size} value={size}>
            {size} / trang
          </option>
        ))}
      </select>
      <span>
        {users.length ? (pagination.page - 1) * pagination.pageSize + 1 : 0}–
        {Math.min(pagination.page * pagination.pageSize, pagination.total)} / {pagination.total}
      </span>
      <div>
        <button
          className="icon-button"
          aria-label="Trang trước"
          disabled={pagination.page <= 1}
          onClick={() => setPage(page - 1)}
        >
          <ChevronLeft size={16} />
        </button>
        <button
          className="icon-button"
          aria-label="Trang sau"
          disabled={pagination.page >= pagination.totalPages}
          onClick={() => setPage(page + 1)}
        >
          <ChevronRight size={16} />
        </button>
      </div>
    </footer>
  );
}
export type AccountTab = 'general' | 'training' | 'security';
export type AccountModal = 'create' | 'edit' | 'subjects' | 'sections' | 'classes' | 'review' | 'bulk-review' | 'bulk-subjects' | 'reset' | 'lock';
const tabLabels = { general: 'Thông tin chung', training: 'Đào tạo', security: 'Bảo mật' };
export function AccountDetail({
  selected,
  selectedSections,
  currentUser,
  accountTab,
  setAccountTab,
  setMobileDetailOpen,
  open,
  save,
  busy,
  detailLoading,
  detailError,
}: {
  selected: User;
  selectedSections: Classroom[];
  currentUser: User;
  accountTab: AccountTab;
  setAccountTab: (tab: AccountTab) => void;
  setMobileDetailOpen: (open: boolean) => void;
  open: (modal: AccountModal, user?: User) => void;
  save: (path: string, options: RequestInit) => Promise<void>;
  busy: boolean;
  detailLoading: boolean;
  detailError: string;
}) {
  const tabs: AccountTab[] = selected.role === 'TECHNICIAN' ? ['general', 'security'] : ['general', 'training', 'security'];
  if (!tabs.includes(accountTab)) accountTab = 'general';
  return (
    <section className="account-detail" aria-label={`Chi tiết tài khoản ${selected.displayName}`}>
      <button className="account-mobile-back" onClick={() => setMobileDetailOpen(false)}>
        <ChevronLeft size={16} /> Danh sách tài khoản
      </button>
      <header className="account-detail-header">
        <span className="account-initials large">{accountInitials(selected.displayName)}</span>
        <div className="account-detail-identity">
          <h2>{selected.displayName}</h2>
          <p>{selected.email}</p>
          <div>
            <span className={`admin-role ${selected.role.toLowerCase()}`}>
              {roleLabels[selected.role]}
            </span>
            <span className={`admin-status ${selected.status === 'LOCKED' ? 'danger' : 'success'}`}>
              {selected.status === 'LOCKED' ? 'Đã khóa' : 'Hoạt động'}
            </span>
            {selected.role === 'LECTURER' && selected.canReviewQuestions && <span className="admin-status success">✓ Có quyền duyệt</span>}
          </div>
        </div>
        <div className="account-detail-actions">
          {selected.role !== 'TECHNICIAN' && <button className="button secondary" onClick={() => open('edit', selected)}>
            <Pencil size={16} /> Sửa hồ sơ
          </button>}
        </div>
      </header>
      <div
        className="account-tabs"
        role="tablist"
        aria-label="Thông tin tài khoản"
        onKeyDown={(event) => {
          // Keyboard focus moves synchronously, before the router commits the new tab.
          const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
          const index = buttons.findIndex(button => button === event.target);
          if (index < 0) return;
          const next =
            event.key === 'ArrowRight'
              ? (index + 1) % tabs.length
              : event.key === 'ArrowLeft'
                ? (index + tabs.length - 1) % tabs.length
                : event.key === 'Home'
                  ? 0
                  : event.key === 'End'
                    ? tabs.length - 1
                    : -1;
          if (next < 0) return;
          event.preventDefault();
          setAccountTab(tabs[next]);
          buttons[next].focus();
        }}
      >
        {tabs.map((tab) => (
          <button
            key={tab}
            id={'account-tab-' + tab}
            aria-controls={'account-panel-' + tab}
            tabIndex={accountTab === tab ? 0 : -1}
            className={accountTab === tab ? 'active' : ''}
            onClick={() => setAccountTab(tab)}
            role="tab"
            aria-selected={accountTab === tab}
          >
            {tabLabels[tab]}
          </button>
        ))}
      </div>
      <div
        hidden={accountTab !== 'general'}
        role="tabpanel"
        id="account-panel-general"
        aria-labelledby="account-tab-general"
      >
        <div className="account-info-grid">
          <div>
            <small>Email</small>
            <strong>{selected.email}</strong>
          </div>
          <div>
            <small>Vai trò</small>
            <strong>{roleLabels[selected.role]}</strong>
          </div>
          <div>
            <small>Số lớp học phần</small>
            <strong>{selected.sectionCount ?? selectedSections.length}</strong>
          </div>
          {selected.role === 'STUDENT' && (
            <div>
              <small>Mã sinh viên</small>
              <strong>{(selected.studentProfile?.studentCode ?? selected.studentCode) || 'Chưa cập nhật'}</strong>
            </div>
          )}
          <div>
            <small>Ngày tạo</small>
            <strong>
              {selected.createdAt
                ? new Intl.DateTimeFormat('vi-VN', {
                    dateStyle: 'medium',
                    timeZone: 'Asia/Ho_Chi_Minh',
                  }).format(new Date(selected.createdAt))
                : 'Chưa có'}
            </strong>
          </div>
        </div>
      </div>
      {tabs.includes('training') && <div
        hidden={accountTab !== 'training'}
        role="tabpanel"
        id="account-panel-training"
        aria-labelledby="account-tab-training"
        className="account-training"
      >
        {detailError && <p role="alert">{detailError}</p>}
        {detailLoading && <p role="status">Đang tải thông tin đào tạo…</p>}
        {!detailLoading && !detailError && accountTab === 'training' && (
          <AccountTraining key={selected.id} selected={selected} sections={selectedSections} open={open} save={save} busy={busy} />
        )}
      </div>}
      <section
        hidden={accountTab !== 'security'}
        role="tabpanel"
        id="account-panel-security"
        aria-labelledby="account-tab-security"
        className="account-security"
      >
        <h3>Bảo mật tài khoản</h3>
        <p>
          Khóa tài khoản sẽ thu hồi phiên đăng nhập hiện hành. Dữ liệu học tập và lịch sử thi được
          giữ nguyên.
        </p>
        {selected.role !== 'TECHNICIAN' && <div className="button-group">
          <button
            className="button secondary"
            disabled={selected.id === currentUser.id}
            onClick={() => open('reset', selected)}
          >
            <RefreshCw size={16} /> Đặt lại mật khẩu
          </button>
          <button
            className={`button ${selected.status === 'LOCKED' ? 'secondary' : 'danger'}`}
            disabled={selected.id === currentUser.id && selected.status !== 'LOCKED'}
            onClick={() =>
              selected.status === 'LOCKED'
                ? void save(`/users/${selected.id}`, {
                    method: 'PATCH',
                    body: JSON.stringify({ status: 'ACTIVE' }),
                  })
                : open('lock', selected)
            }
          >
            {selected.status === 'LOCKED' ? <UnlockKeyhole size={16} /> : <LockKeyhole size={16} />}
            {selected.status === 'LOCKED' ? 'Mở khóa tài khoản' : 'Khóa tài khoản'}
          </button>
        </div>}
      </section>
    </section>
  );
}

function AccountTraining({ selected, sections, open, save, busy }: {
  selected: User;
  sections: Classroom[];
  open: (modal: AccountModal, user: User) => void;
  save: (path: string, options: RequestInit) => Promise<void>;
  busy: boolean;
}) {
  const lecturer = selected.role === 'LECTURER';
  const subjects = selected.subjectAssignments ?? [];
  const review = Boolean(selected.canReviewQuestions);
  const code = selected.studentProfile?.studentCode ?? '';
  return <>
    {lecturer ? (
      <section className="account-info-card">
        <div className="account-block-heading">
          <h3>Môn phụ trách ({subjects.length})</h3>
          <button className="button secondary small" onClick={() => open('subjects', selected)}>Sửa môn</button>
        </div>
        <div className="account-subject-tags">
          {subjects.map(({ subject }) => <span key={subject.id}><strong>{subject.code}</strong> {subject.name}</span>)}
        </div>
        {!subjects.length && <p>Chưa có môn phụ trách.</p>}
      </section>
    ) : (
      <section className="account-info-card">
        <form className="account-code-form" onSubmit={(event) => {
          event.preventDefault();
          const studentCode = new FormData(event.currentTarget).get('studentCode');
          void save(`/admin/students/${selected.id}/profile`, { method: 'PUT', body: JSON.stringify({ studentCode }) });
        }}>
          <Field label="Mã sinh viên">
            <LimitedInput key={code} maxLength={50} name="studentCode" defaultValue={code} minLength={2} placeholder="Ví dụ SV26AI001" required />
          </Field>
          <button className="button secondary small" disabled={busy}>Lưu mã sinh viên</button>
        </form>
      </section>
    )}
    <section className="account-info-card">
      <div className="account-block-heading">
        <h3>{lecturer ? 'Lớp học phần' : 'Lớp học phần đang học'} ({sections.length})</h3>
        <button type="button" className="button secondary small"
          disabled={lecturer ? !subjects.length : selected.status === 'LOCKED'}
          aria-describedby={lecturer && !subjects.length ? 'account-section-hint' : undefined}
          onClick={() => open(lecturer ? 'sections' : 'classes', selected)}>
          {lecturer ? 'Gán thêm lớp' : 'Thêm vào lớp'}
        </button>
      </div>
      {lecturer && !subjects.length && <p id="account-section-hint">Phân công môn trước khi gán lớp.</p>}
      {!lecturer && selected.status === 'LOCKED' && <p>Mở khóa tài khoản trước khi thêm vào lớp.</p>}
      {sections.length > 0 ? <ul className="account-section-links">
        {sections.map((section) => <li key={section.id}>
          <Link to={`/admin/course-sections/${section.id}`}>{section.code ? `${section.code} · ` : ''}{section.name}</Link>
          <small>{section.subject.name} · {section.term}</small>
        </li>)}
      </ul> : <p>Chưa có lớp học phần.</p>}
    </section>
    {lecturer && <section className="account-info-card">
      <div className="account-block-heading">
        <h3 id="account-review-label">Quyền duyệt câu hỏi</h3>
        <div className="account-review-state">
          <span className={review ? 'admin-status success' : undefined}>{review ? 'Đang bật' : 'Đang tắt'}</span>
          <button type="button" className="account-review-switch" role="switch"
            aria-labelledby="account-review-label" aria-describedby="account-review-scope" aria-checked={review}
            disabled={busy || (!subjects.length && !review)}
            onClick={() => review ? open('review', selected) : void save(`/users/${selected.id}`, {
              method: 'PATCH', body: JSON.stringify({ canReviewQuestions: true }),
            })}><span /></button>
        </div>
      </div>
      {subjects.length > 0 ? <p id="account-review-scope">{review ? 'Được duyệt câu hỏi thuộc' : 'Khi bật, được duyệt câu hỏi thuộc'} {subjects.length} môn phụ trách.</p>
        : <div className="account-review-callout">
        <p id="account-review-scope">Giảng viên cần có môn phụ trách để được cấp quyền duyệt.</p>
        <button className="button secondary small" onClick={() => open('subjects', selected)}>Phân công môn trước</button>
      </div>}
    </section>}
  </>;
}
