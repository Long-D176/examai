import type { User } from './types';

export const SESSION_EXPIRED = 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.';
export const SESSION_CHANGED = 'Phiên đăng nhập đã thay đổi ở tab khác. Vui lòng đăng nhập lại.';

export function createSessionCheck(
  user: Pick<User, 'id' | 'role' | 'mustChangePassword'>,
  readUser: () => Promise<{ user: User }>,
  onInvalid: (notice: string) => void,
) {
  let active = true;
  let pending: Promise<void> | undefined;
  let lastCheck = -Infinity;
  let unauthorized = false;

  function invalidate(notice: string) {
    if (!active) return;
    active = false;
    onInvalid(notice);
  }

  function check(status?: number): Promise<void> {
    if (!active) return Promise.resolve();
    unauthorized ||= status === 401;
    if (pending) return pending;
    // Lỗi API luôn được kiểm tra; chỉ throttle sự kiện focus/visibility.
    if (status === undefined && Date.now() - lastCheck < 5000) return Promise.resolve();
    lastCheck = Date.now();
    pending = readUser().then((data) => {
      if (unauthorized || !data.user?.id || !data.user.role) invalidate(SESSION_EXPIRED);
      else if (data.user.id !== user.id || data.user.role !== user.role) invalidate(SESSION_CHANGED);
      else if (Boolean(data.user.mustChangePassword) !== Boolean(user.mustChangePassword)) invalidate('Bạn cần đăng nhập lại để đổi mật khẩu.');
    }).catch(() => invalidate(SESSION_EXPIRED)).finally(() => {
      pending = undefined;
      unauthorized = false;
    });
    return pending;
  }

  return { check, stop: () => { active = false; } };
}
