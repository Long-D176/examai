export const notificationBadge = (count: number) => count <= 0 ? '' : count > 9 ? '9+' : String(count);
const day = (value: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit' }).format(value);
export const notificationToday = (value: string, now = new Date()) => day(new Date(value)) === day(now);
export function notificationTime(value: string, now = new Date()) {
  const date = new Date(value);
  const minutes = Math.max(0, Math.floor((now.getTime() - date.getTime()) / 60_000));
  if (minutes < 1) return 'Vừa xong';
  if (minutes < 60) return `${minutes} phút trước`;
  if (notificationToday(value, now)) return `${Math.floor(minutes / 60)} giờ trước`;
  if (day(date) === day(new Date(now.getTime() - 86_400_000))) return 'Hôm qua';
  return date.toLocaleDateString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' });
}
