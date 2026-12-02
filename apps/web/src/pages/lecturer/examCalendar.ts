import type { Semester } from '../../types';
import { localDateTime } from '../../format';

const calendar = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh', dateStyle: 'short' });
const display = (date: string) => date.split('-').reverse().join('/');

export function examDateLimits(semester?: Semester, allowPast = false) {
  const now = Date.now() - 5 * 60_000;
  const start = semester?.startsAt ? Date.parse(`${calendar.format(new Date(semester.startsAt))}T00:00:00+07:00`) : undefined;
  const end = semester?.endsAt ? new Date(`${calendar.format(new Date(semester.endsAt))}T23:59:00+07:00`) : undefined;
  const earliest = allowPast ? start : Math.max(start ?? now, now);
  return { min: earliest === undefined ? undefined : localDateTime(new Date(earliest)), max: end ? localDateTime(end) : undefined };
}

export function examCalendarError(
  opensAt: string, closesAt: string, duration: string,
  mode: 'SYNCHRONOUS' | 'ASYNCHRONOUS', semester?: Semester, requireFuture = true,
) {
  const minutes = Number(duration);
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > 480) return 'Thời lượng làm bài phải từ 1 đến 480 phút.';
  const open = new Date(opensAt);
  const close = new Date(closesAt);
  if (!Number.isFinite(+open) || !Number.isFinite(+close)) return 'Hãy nhập thời gian mở và thời gian đóng kỳ thi.';
  if (requireFuture && +open < Date.now() - 5 * 60_000) return 'Thời gian mở kỳ thi đã qua. Hãy chọn thời gian mở mới.';
  if (+open >= +close) return 'Thời gian đóng phải sau thời gian mở.';
  if (mode === 'ASYNCHRONOUS' && +close - +open <= minutes * 60_000) return 'Khung giờ thi linh hoạt phải dài hơn thời lượng làm bài.';
  if (semester?.startsAt && semester.endsAt) {
    const start = calendar.format(new Date(semester.startsAt));
    const end = calendar.format(new Date(semester.endsAt));
    if (calendar.format(open) < start || calendar.format(close) > end)
      return `Kỳ thi phải nằm trong ${semester.name} (${display(start)} – ${display(end)}).`;
  }
}
