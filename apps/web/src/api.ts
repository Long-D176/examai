import type { ApiError } from '@examai/contracts';
import type { NotificationPage, User } from './types';
import { createSessionCheck } from './session';
import { formatDate } from './format';

let csrf = document.cookie.match(/(?:^|; )__Host-examai_csrf=([^;]*)/)?.[1]
  ?? document.cookie.match(/(?:^|; )examai_csrf=([^;]*)/)?.[1] ?? '';
let checkSession: ((status: number) => Promise<void>) | undefined;

export function watchSession(user: User, onInvalid: (notice: string) => void) {
  // Gọi request trực tiếp và bỏ hook để /auth/me không tự gọi lại chính nó.
  const session = createSessionCheck(user, () => request<{ user: User }>('/auth/me', {}, false), onInvalid);
  checkSession = session.check;
  return {
    check: session.check,
    stop: () => {
      session.stop();
      if (checkSession === session.check) checkSession = undefined;
    },
  };
}

/** Lỗi API giữ lại mã nghiệp vụ và chi tiết; vẫn là `Error` nên mọi chỗ đọc `.message` không đổi. */
export class ApiRequestError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string, readonly details?: unknown) {
    super(message);
  }
}

/** Trùng mã lỗi `SUBJECT_ENROLLMENT_CONFLICT` của API. */
const SUBJECT_ENROLLMENT_CONFLICT = 'SUBJECT_ENROLLMENT_CONFLICT';

interface EnrollmentConflict {
  studentName: string;
  studentCode: string | null;
  sectionCode: string;
  existingSectionCode: string;
  subjectName: string;
}

/**
 * Sinh viên sắp học từ hai lớp học phần trở lên của cùng một môn trong cùng học kỳ.
 * Đây là cảnh báo, không phải lỗi cứng: Admin xem danh sách và tự quyết định.
 */
function confirmEnrollmentConflicts(error: ApiRequestError) {
  const conflicts = ((error.details as { conflicts?: EnrollmentConflict[] } | undefined)?.conflicts ?? []);
  const shown = conflicts.slice(0, 10).map((c) => `• ${c.studentName}${c.studentCode ? ` (${c.studentCode})` : ''}: đang học ${c.existingSectionCode}, thêm ${c.sectionCode} — ${c.subjectName}`);
  if (conflicts.length > shown.length) shown.push(`… và ${conflicts.length - shown.length} trường hợp khác`);
  return window.confirm(['Sinh viên học trùng môn trong cùng học kỳ', '', ...shown, '', 'Vẫn lưu thay đổi?'].join('\n'));
}

type ScheduleConflict = {
  studentName?: string;
  studentCode?: string | null;
  lecturerName?: string;
  exam: { title: string; opensAt: string; closesAt: string };
};

function confirmScheduleConflicts(error: ApiRequestError) {
  const conflicts = (error.details as { conflicts?: ScheduleConflict[] } | undefined)?.conflicts ?? [];
  const shown = conflicts.slice(0, 10).map(({ studentName, studentCode, lecturerName, exam }) => {
    const who = studentName ? `${studentName}${studentCode ? ` (${studentCode})` : ''}` : `Giảng viên ${lecturerName}`;
    return `• ${who}: ${exam.title} · ${formatDate(exam.opensAt)} – ${formatDate(exam.closesAt)}`;
  });
  if (conflicts.length > shown.length) shown.push(`… và ${conflicts.length - shown.length} trường hợp khác`);
  return window.confirm([error.message, '', ...shown, '', 'Vẫn tiếp tục?'].join('\n'));
}

async function request<T>(path: string, options: RequestInit, monitor = true): Promise<T> {
  const sessionCheck = monitor ? checkSession : undefined;
  const response = await fetch(`/api/v1${path}`, {
    credentials: 'include',
    ...options,
    headers: {
      ...(options.body instanceof FormData ? {} : { 'content-type': 'application/json' }),
      ...(csrf ? { 'x-csrf-token': csrf } : {}),
      ...options.headers,
    },
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 401 || response.status === 403) await sessionCheck?.(response.status);
    const error = data as Partial<ApiError>;
    throw new ApiRequestError(
      Array.isArray(error.message)
        ? error.message.join(', ')
        : error.message ||
          (response.status === 403
            ? 'Bạn không có quyền thực hiện thao tác này'
            : response.status === 409
              ? 'Dữ liệu đã thay đổi, vui lòng tải lại'
              : 'Không thể kết nối máy chủ'),
      response.status,
      error.code,
      error.details,
    );
  }
  return data as T;
}

export async function api<T>(path: string, options: RequestInit = {}): Promise<T> {
  try {
    return await request<T>(path, options);
  } catch (cause) {
    // Mọi thao tác xếp lớp đều đi qua đây: hỏi Admin một lần rồi gửi lại cùng yêu cầu kèm xác nhận.
    if (cause instanceof ApiRequestError && cause.status === 409 && (cause.code === 'EXAM_SCHEDULE_CONFLICT' || cause.code === 'LECTURER_SCHEDULE_CONFLICT') && typeof options.body === 'string') {
      if (!confirmScheduleConflicts(cause)) throw new ApiRequestError('Đã hủy thao tác vì trùng lịch thi.', 409, 'CANCELLED');
      const body = JSON.parse(options.body) as Record<string, unknown>;
      return request<T>(path, { ...options, body: JSON.stringify({ ...body, confirmScheduleConflicts: true }) });
    }
    if (!(cause instanceof ApiRequestError) || cause.code !== SUBJECT_ENROLLMENT_CONFLICT || typeof options.body !== 'string') throw cause;
    if (!confirmEnrollmentConflicts(cause)) throw new ApiRequestError('Đã hủy, chưa lưu thay đổi xếp lớp.', cause.status, 'CANCELLED');
    const body = JSON.parse(options.body) as Record<string, unknown>;
    return request<T>(path, { ...options, body: JSON.stringify({ ...body, confirmConflicts: true }) });
  }
}

/** Tên tệp từ Content-Disposition (ưu tiên filename* UTF-8). */
export function filenameFromDisposition(header: string | null, fallback: string) {
  const utf8 = header?.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
  if (utf8) { try { return decodeURIComponent(utf8); } catch { /* dùng bản ASCII */ } }
  return header?.match(/filename="([^"]+)"/i)?.[1] ?? fallback;
}

/** Tải tệp do API sinh (xuất PDF/Word/Excel/CSV) và kích hoạt lưu trên trình duyệt. Lỗi trả về dạng JSON như `api`. */
export async function apiDownload(path: string, fallbackName = 'export') {
  const response = await fetch(`/api/v1${path}`, { credentials: 'include', headers: csrf ? { 'x-csrf-token': csrf } : {} });
  if (!response.ok) {
    if (response.status === 401 || response.status === 403) await checkSession?.(response.status);
    const error = (await response.json().catch(() => ({}))) as Partial<ApiError>;
    throw new ApiRequestError(Array.isArray(error.message) ? error.message.join(', ') : error.message || 'Không tải được tệp', response.status, error.code, error.details);
  }
  const name = filenameFromDisposition(response.headers.get('content-disposition'), fallbackName);
  const url = URL.createObjectURL(await response.blob());
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  document.body.appendChild(anchor);
  try { anchor.click(); } finally {
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return name;
}

/** Lưu token CSRF nhận sau đăng nhập; chuỗi rỗng khi phiên kết thúc. */
export function setCsrfToken(value: string) {
  csrf = value;
}

export const notificationsApi = {
  list: ({ cursor, unread, signal }: { cursor?: string; unread?: boolean; signal?: AbortSignal } = {}) => {
    const query = new URLSearchParams({ limit: '20' });
    if (cursor) query.set('cursor', cursor);
    if (unread) query.set('unread', '1');
    return api<NotificationPage>(`/notifications?${query}`, { signal });
  },
  count: (signal?: AbortSignal) => api<{ count: number }>('/notifications/unread-count', { signal }),
  read: (id: string) => api<{ success: boolean }>(`/notifications/${id}/read`, { method: 'POST' }),
  readAll: () => api<{ success: boolean }>('/notifications/read-all', { method: 'POST' }),
};
