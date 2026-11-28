export type ManagedRole = 'TECHNICIAN' | 'LECTURER' | 'STUDENT';
export type Role = ManagedRole | 'OWNER';

export interface OwnerUser {
  id: string;
  email: string;
  displayName: string;
  role: Role;
  status: 'ACTIVE' | 'LOCKED';
  updatedAt: string;
  mustChangePassword: boolean;
  studentProfile: { studentCode: string | null; administrativeClassId: string | null } | null;
}
export interface Me { id: string; email: string; displayName: string; role: 'OWNER'; mustChangePassword: boolean }
export interface Lookup { id: string; code: string; name: string }
export interface Lookups { administrativeClasses: Lookup[]; subjects: Lookup[]; courseSections: Lookup[] }
export interface AuditEntry {
  id: string;
  action: string;
  entityType: string;
  entityId: string | null;
  diff: unknown;
  createdAt: string;
  actor: { displayName: string; email: string } | null;
}
export interface Issue { code: string; message: string; count?: number; items?: { id: string; label: string }[] }
export interface RoleChangePreview {
  user: Pick<OwnerUser, 'id' | 'email' | 'displayName' | 'role' | 'status' | 'updatedAt'>;
  targetRole: ManagedRole;
  blockers: Issue[];
  effects: Issue[];
  warnings: Issue[];
  canProceed: boolean;
}

export const ROLE_LABEL: Record<Role, string> = { OWNER: 'Admin', TECHNICIAN: 'Kỹ thuật viên', LECTURER: 'Giảng viên', STUDENT: 'Thí sinh' };
export const MANAGED_ROLES: ManagedRole[] = ['TECHNICIAN', 'LECTURER', 'STUDENT'];

export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string, readonly details?: unknown) {
    super(message);
  }
}

let csrf = readCsrf();
function readCsrf() {
  return document.cookie.match(/(?:^|; )__Host-examai_owner_csrf=([^;]*)/)?.[1]
    ?? document.cookie.match(/(?:^|; )examai_owner_csrf=([^;]*)/)?.[1] ?? '';
}
export function setCsrf(token: string) { csrf = token; }

let onUnauthorized: (() => void) | undefined;
export function handleUnauthorized(callback: () => void) { onUnauthorized = callback; }

export async function api<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const response = await fetch(`/api/v1/owner${path}`, {
    method: init.method ?? 'GET',
    credentials: 'same-origin',
    headers: { ...(init.body instanceof FormData ? {} : { 'content-type': 'application/json' }), ...(csrf ? { 'x-csrf-token': csrf } : {}) },
    body: init.body === undefined ? undefined : init.body instanceof FormData ? init.body : JSON.stringify(init.body),
  });
  const text = await response.text();
  const data = text ? JSON.parse(text) as Record<string, unknown> : {};
  if (!response.ok) {
    const raw = data.message;
    const message = Array.isArray(raw) ? raw.join('; ') : typeof raw === 'string' ? raw : 'Có lỗi xảy ra';
    if (response.status === 401 && !path.startsWith('/auth/')) onUnauthorized?.();
    throw new ApiError(message, response.status, typeof data.code === 'string' ? data.code : undefined, data.details);
  }
  return data as T;
}

export const errorText = (error: unknown) => error instanceof Error ? error.message : 'Có lỗi xảy ra';
export const formatTime = (value: string) => new Intl.DateTimeFormat('vi-VN', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(value));

/** Tải tệp trong phiên Admin; tên tải về lấy từ header của server. */
export async function apiDownload(path: string, fallback: string): Promise<void> {
  const response = await fetch(`/api/v1/owner${path}`, { credentials: 'same-origin' });
  if (!response.ok) {
    if (response.status === 401) onUnauthorized?.();
    const data = await response.json().catch(() => ({})) as { message?: string | string[] };
    throw new ApiError(Array.isArray(data.message) ? data.message.join('; ') : data.message || 'Không tải được tệp', response.status);
  }
  const disposition = response.headers.get('content-disposition') ?? '';
  const encoded = disposition.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
  let filename = disposition.match(/filename="([^"]+)"/i)?.[1] ?? fallback;
  if (encoded) { try { filename = decodeURIComponent(encoded); } catch { /* dùng tên dự phòng */ } }
  const url = URL.createObjectURL(await response.blob());
  const anchor = document.createElement('a');
  anchor.href = url; anchor.download = filename.replace(/[\\/]/g, '_'); document.body.appendChild(anchor);
  try { anchor.click(); } finally { anchor.remove(); setTimeout(() => URL.revokeObjectURL(url), 0); }
}
