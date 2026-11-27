import { ReactNode, useEffect, useRef } from 'react';
import { CircleAlert, FileClock, RefreshCw, X } from 'lucide-react';
import { api } from './api';
import { useExitTransition } from './hooks';

export type Role = 'TECHNICIAN' | 'LECTURER' | 'STUDENT';
export type User = {
  id: string;
  email: string;
  displayName: string;
  role: Role;
  status?: string;
  enrollmentStatus?: 'ENROLLED' | 'WITHDRAWN' | 'COMPLETED';
  createdAt?: string;
  canReviewQuestions?: boolean;
  studentProfile?: {
    studentCode: string | null;
    administrativeClassId?: string | null;
    administrativeClass: { id?: string; code: string; name: string } | null;
  } | null;
  subjectAssignments?: { subject: Subject }[];
  memberships?: { class: { id: string; name: string } }[];
  lecturedClasses?: { id: string; name: string }[];
};
export type Subject = {
  id: string;
  code: string;
  name: string;
  createdAt?: string;
  topics?: { id: string; name: string }[];
};
export type Classroom = {
  id: string;
  code?: string;
  name: string;
  term: string;
  semesterId?: string;
  subjectId?: string;
  subject: Subject;
  lecturer?: { id: string; displayName: string };
  _count: { members: number };
};
export type Semester = { id: string; code: string; name: string; academicYear: string; startsAt: string; endsAt: string; mappingVerified?: boolean };
export type AdministrativeClass = { id: string; code: string; name: string; _count: { students: number } };
export type ErrorProp = { setError: (value: string) => void };
export type Pagination = { page: number; pageSize: number; total: number; totalPages: number };
export const roleLabels: Record<Role, string> = {
  TECHNICIAN: 'Kỹ thuật viên',
  LECTURER: 'Giảng viên',
  STUDENT: 'Thí sinh',
};

export async function loadLecturers() {
  const items: User[] = [];
  let page = 1;
  let totalPages = 1;
  do {
    const result = await api<{ items: User[]; pagination: Pagination }>(`/users?role=LECTURER&pageSize=100&page=${page}`);
    items.push(...result.items);
    totalPages = result.pagination.totalPages;
    page += 1;
  } while (page <= totalPages);
  return { items };
}

export function PageHeading({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="admin-page-heading">
      <div>
        <h2>{title}</h2>
        <p>{description}</p>
      </div>
      {action}
    </div>
  );
}

export function Surface({
  title,
  action,
  children,
  className = '',
}: {
  title?: string;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`admin-surface ${className}`}>
      {(title || action) && (
        <header>
          {title && <h3>{title}</h3>}
          {action}
        </header>
      )}
      {children}
    </section>
  );
}

export function AdminLoading() {
  return (
    <div className="admin-loading" aria-label="Đang tải">
      <span className="skeleton-block title" />
      <div className="admin-metric-grid">
        {[1, 2, 3, 4].map((item) => (
          <span className="skeleton-block stat" key={item} />
        ))}
      </div>
      <span className="skeleton-block table" />
    </div>
  );
}

export function Empty({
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

export function formatDate(value?: string) {
  if (!value) return 'Chưa có';
  return new Intl.DateTimeFormat('vi-VN', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Asia/Ho_Chi_Minh' }).format(
    new Date(value),
  );
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
    </label>
  );
}
export function DialogActions({ onCancel, submit, disabled = false }: { onCancel: () => void; submit: string; disabled?: boolean }) {
  return (
    <div className="admin-dialog-actions">
      <button type="button" className="button secondary" onClick={onCancel}>
        Hủy
      </button>
      <button className="button primary" disabled={disabled}>{submit}</button>
    </div>
  );
}
export function Dialog({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const dialogRef = useRef<HTMLElement>(null);
  const { closing, close } = useExitTransition(onClose);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    dialogRef.current?.focus();
    return () => previous?.focus();
  }, []);
  return (
    <div
      className={`modal-backdrop${closing ? ' is-closing' : ''}`}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) close();
      }}
    >
      <section
        ref={dialogRef}
        tabIndex={-1}
        className="modal admin-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onKeyDown={(event) => {
          if (event.key === 'Escape') close();
          if (event.key !== 'Tab') return;
          const elements = dialogRef.current?.querySelectorAll<HTMLElement>(
            'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href]',
          );
          if (!elements?.length) return;
          const first = elements[0];
          const last = elements[elements.length - 1];
          if (
            event.shiftKey &&
            (document.activeElement === first || document.activeElement === dialogRef.current)
          ) {
            event.preventDefault();
            last.focus();
          } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault();
            first.focus();
          }
        }}
      >
        <header>
          <h2>{title}</h2>
          <button className="icon-button" aria-label="Đóng" onClick={close}>
            <X size={18} />
          </button>
        </header>
        {children}
      </section>
    </div>
  );
}

export function LoadError({ message, retry }: { message: string; retry: () => void }) {
  return (
    <Surface>
      <div className="admin-empty" role="alert">
        <CircleAlert size={28} />
        <strong>Không tải được dữ liệu</strong>
        <span>{message}</span>
        <button className="button secondary" onClick={retry}>
          <RefreshCw size={16} /> Thử lại
        </button>
      </div>
    </Surface>
  );
}
