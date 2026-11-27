import {
  FileClock,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  LockKeyhole,
  Pencil,
  RefreshCw,
  School,
  UnlockKeyhole,
  Users,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import type { User, Classroom, Pagination } from './admin-ui';
import { accountInitials } from './account-initials';
const roleLabels = { TECHNICIAN: 'Kỹ thuật viên', LECTURER: 'Giảng viên', STUDENT: 'Thí sinh' };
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
}: ListProps) {
  return (
    <section className="account-master" aria-label="Danh sách tài khoản">
      <header>
        <div>
          <h3>Danh sách tài khoản</h3>
          <span>{pagination.total} tài khoản</span>
        </div>
      </header>
      <div className="account-list">
        {!users.length && (
          <Empty
            icon={Users}
            title="Không tìm thấy tài khoản"
            description="Thử thay đổi bộ lọc hoặc thêm tài khoản mới."
          />
        )}
        {users.map((user) => (
          <button
            key={user.id}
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
            <span className={`admin-role ${user.role.toLowerCase()}`}>{roleLabels[user.role]}</span>
            {user.status === 'LOCKED' && <span className="account-state locked">Đã khóa</span>}
          </button>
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
type Tab = 'general' | 'training' | 'security';
export function AccountDetail({
  selected,
  selectedSections,
  currentUser,
  accountTab,
  setAccountTab,
  setMobileDetailOpen,
  open,
  save,
}: {
  selected: User;
  selectedSections: Classroom[];
  currentUser: User;
  accountTab: Tab;
  setAccountTab: (tab: Tab) => void;
  setMobileDetailOpen: (open: boolean) => void;
  open: (
    modal: 'create' | 'edit' | 'subjects' | 'profile' | 'reset' | 'lock' | null,
    user?: User,
  ) => void;
  save: (path: string, options: RequestInit) => Promise<void>;
}) {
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
          </div>
        </div>
        <div className="account-detail-actions">
          {selected.role !== 'TECHNICIAN' && <button className="button secondary" onClick={() => open('edit', selected)}>
            <Pencil size={16} /> Sửa hồ sơ
          </button>}
          {selected.role === 'STUDENT' && (
            <button className="button secondary" onClick={() => open('profile', selected)}>
              <School size={16} /> Hồ sơ sinh viên
            </button>
          )}
          {selected.role === 'LECTURER' && (
            <button className="button secondary" onClick={() => open('subjects', selected)}>
              <BookOpen size={16} /> Phân công môn
            </button>
          )}
        </div>
      </header>
      <div
        className="account-tabs"
        role="tablist"
        aria-label="Thông tin tài khoản"
        onKeyDown={(event) => {
          const keys = ['general', 'training', 'security'] as const;
          const index = keys.indexOf(accountTab);
          const next =
            event.key === 'ArrowRight'
              ? (index + 1) % 3
              : event.key === 'ArrowLeft'
                ? (index + 2) % 3
                : event.key === 'Home'
                  ? 0
                  : event.key === 'End'
                    ? 2
                    : -1;
          if (next < 0) return;
          event.preventDefault();
          setAccountTab(keys[next]);
          event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next].focus();
        }}
      >
        {(['general', 'training', 'security'] as const).map((tab, index) => (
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
            {['Thông tin chung', 'Đào tạo', 'Bảo mật'][index]}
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
            <strong>{selectedSections.length}</strong>
          </div>
          {selected.role === 'STUDENT' && (
            <div>
              <small>Mã sinh viên</small>
              <strong>{selected.studentProfile?.studentCode || 'Chưa cập nhật'}</strong>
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
      <div
        hidden={accountTab !== 'training'}
        role="tabpanel"
        id="account-panel-training"
        aria-labelledby="account-tab-training"
        className="account-training"
      >
        {selected.role === 'STUDENT' && (
          <section className="account-info-card">
            <h3>Thông tin đào tạo</h3>
            <div className="account-info-grid">
              <div>
                <small>Mã sinh viên</small>
                <strong>{selected.studentProfile?.studentCode || 'Chưa cập nhật'}</strong>
              </div>
              <div>
                <small>Lớp hành chính</small>
                <strong>
                  {selected.studentProfile?.administrativeClass
                    ? `${selected.studentProfile.administrativeClass.code} · ${selected.studentProfile.administrativeClass.name}`
                    : 'Chưa gán'}
                </strong>
              </div>
            </div>
            <p>Lớp hành chính không quyết định quyền dự thi.</p>
            <button className="button secondary small" onClick={() => open('profile', selected)}>
              <Pencil size={15} /> Cập nhật mã SV / lớp hành chính
            </button>
          </section>
        )}
        {selected.role === 'LECTURER' && (
          <section className="account-info-card">
            <h3>Môn được phân công</h3>
            <div className="account-subject-tags">
              {selected.subjectAssignments?.length ? (
                selected.subjectAssignments.map(({ subject }) => (
                  <span key={subject.id}>
                    <strong>{subject.code}</strong> {subject.name}
                  </span>
                ))
              ) : (
                <p>Chưa có môn được phân công.</p>
              )}
            </div>
            <p>Quyền duyệt câu hỏi: {selected.canReviewQuestions ? 'Được phép' : 'Chưa cấp'}.</p>
          </section>
        )}
        {selected.role === 'TECHNICIAN' && (
          <section className="account-info-card">
            <h3>Phạm vi quản trị</h3>
            <p>Vận hành đào tạo theo vai trò Kỹ thuật viên. Tài khoản này chỉ được xem.</p>
          </section>
        )}
        {(selected.role === 'STUDENT' || selected.role === 'LECTURER') && (
          <section className="account-info-card">
            <h3>
              {selected.role === 'STUDENT' ? 'Lớp học phần đã đăng ký' : 'Lớp học phần phụ trách'}
            </h3>
            {selectedSections.length ? (
              <div className="admin-table-wrap">
                <table className="admin-table">
                  <thead>
                    <tr>
                      <th>Mã lớp học phần</th>
                      <th>Lớp học phần</th>
                      <th>Môn học</th>
                      <th>Giảng viên</th>
                      <th>Học kỳ</th>
                    </tr>
                  </thead>
                  <tbody>
                    {selectedSections.map((section) => (
                      <tr key={section.id}>
                        <td>{section.code || '—'}</td>
                        <td>
                          <Link to={`/admin/course-sections/${section.id}`}>
                            <strong>{section.name}</strong>
                          </Link>
                        </td>
                        <td>{section.subject.name}</td>
                        <td>{section.lecturer?.displayName || 'Chưa phân công'}</td>
                        <td>{section.term}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p>Chưa có lớp học phần.</p>
            )}
            {selected.role === 'LECTURER' && (
              <button className="button secondary small" onClick={() => open('edit', selected)}>
                <Pencil size={15} /> Phân lớp trong hồ sơ
              </button>
            )}
            <p className="admin-form-note">
              {selected.role === 'STUDENT'
                ? 'Xếp hoặc rút sinh viên khỏi lớp tại trang Lớp học phần.'
                : 'Phân lớp tại Sửa hồ sơ; chỉ phân được lớp thuộc môn đã phân công. Muốn bỏ một lớp, hãy gán lớp đó cho giảng viên khác.'}{' '}
              <Link to="/admin/course-sections">Mở Lớp học phần</Link>
            </p>
          </section>
        )}
      </div>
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
