import type { Role } from './types';

export function formatFileSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export const normalizeIntegerInput = (value: string) => value.replace(/^0+(?=\d)/u, '');

export function statusTone(value: string) {
  const key = value.toUpperCase();
  return [
    'APPROVED',
    'SUCCEEDED',
    'SUBMITTED',
    'AUTO_SUBMITTED',
    'ACCEPTED',
    'ACTIVE',
    'STABLE',
    'CORRECT',
  ].includes(key)
    ? 'success'
    : ['PUBLISHED', 'IN_PROGRESS', 'RUNNING'].includes(key)
      ? 'info'
      : ['PENDING', 'QUEUED', 'SCHEDULED', 'NEEDS_REVIEW'].includes(key)
        ? 'warning'
        : ['FAILED', 'REJECTED', 'LOCKED', 'INCORRECT'].includes(key)
          ? 'danger'
          : key === 'DRAFT'
            ? 'draft'
            : ['CLOSED', 'ARCHIVED'].includes(key)
              ? 'closed'
              : 'neutral';
}

export function localDateTime(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}T${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

export function roleLabel(r: Role) {
  return r === 'LECTURER' ? 'Giảng viên' : r === 'STUDENT' ? 'Thí sinh' : 'Kỹ thuật viên';
}

export function difficultyLabel(v: string) {
  return v === 'EASY'
    ? 'Dễ'
    : v === 'MEDIUM'
      ? 'Trung bình'
      : v === 'HARD'
        ? 'Khó'
        : 'Chưa xác định';
}

export function statusLabel(v: string) {
  const m: Record<string, string> = {
    DRAFT: 'Bản nháp',
    PENDING: 'Chờ duyệt',
    APPROVED: 'Đã duyệt',
    ARCHIVED: 'Lưu trữ',
    PUBLISHED: 'Đang mở',
    SCHEDULED: 'Chưa đến giờ mở',
    CLOSED: 'Đã đóng',
    PAUSED: 'Tạm dừng cho vào thi',
    SUBMITTED: 'Đã nộp',
    AUTO_SUBMITTED: 'Tự động nộp',
    IN_PROGRESS: 'Đang làm',
    QUEUED: 'Chờ xử lý',
    RUNNING: 'Đang tạo',
    SUCCEEDED: 'Hoàn thành',
    FAILED: 'Thất bại',
    READY: 'Sẵn sàng',
    NEEDS_OCR: 'Cần nhận dạng văn bản',
    ACCEPTED: 'Đã đưa vào ngân hàng',
    REJECTED: 'Đã từ chối',
    ACTIVE: 'Đang hoạt động',
    LOCKED: 'Đã khóa',
    NEEDS_REVIEW: 'Cần xem lại',
    INSUFFICIENT_DATA: 'Chưa đủ dữ liệu',
    STABLE: 'Ổn định',
    CORRECT: 'Đúng',
    INCORRECT: 'Sai',
  };
  return m[v.toUpperCase()] ?? v;
}

export function formatDate(v: string) {
  return new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(v));
}

export function formatDay(v: string) {
  return new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(new Date(v));
}

/** Một tên gọi duy nhất cho lịch thi trên mọi màn hình. */
export function scheduleModeLabel(mode: string | null | undefined) {
  return mode === 'ASYNCHRONOUS' ? 'Thi linh hoạt' : 'Thi đồng loạt';
}

/** Điểm hệ 10 luôn hiển thị hai chữ số thập phân, giống báo cáo giảng viên. */
export function formatScore(v: number | string | null | undefined) {
  if (v === null || v === undefined || v === '') return '—';
  const n = Number(v);
  return Number.isFinite(n) ? n.toFixed(2) : String(v);
}

export function formatTime(v: number) {
  return [Math.floor(v / 3600), Math.floor((v % 3600) / 60), v % 60]
    .map((n) => String(n).padStart(2, '0'))
    .join(':');
}

export function formatDuration(seconds: number) {
  if (seconds < 60) return `${seconds} giây`;
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return rest ? `${minutes} phút ${rest} giây` : `${minutes} phút`;
}
