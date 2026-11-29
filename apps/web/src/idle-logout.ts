/**
 * Đăng xuất khi người dùng không thao tác. Server cũng tự hủy phiên không có request (`session-idle.ts`), nhưng
 * trang đang mở vẫn gọi API nền (chuông thông báo, hỏi tiến độ) nên trình duyệt phải tự đo thao tác thật.
 */
export const IDLE_MINUTES = { APP: 30, OWNER: 15 } as const;
export const IDLE_NOTICE = 'Bạn đã được đăng xuất do không thao tác trong một thời gian. Vui lòng đăng nhập lại.';

const EVENTS = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart'] as const;
const CHECK_MS = 15_000;
const PING_MS = 60_000;

export function startIdleLogout({ audience, onIdle, keepAlive, isExempt }: {
  audience: keyof typeof IDLE_MINUTES;
  onIdle: () => void;
  /** Báo server còn người dùng: đang gõ một biểu mẫu dài thì không có request nào khác. */
  keepAlive: () => void;
  /** Màn hình không được tự đăng xuất (phòng thi: đọc đề lâu không chạm máy là bình thường). */
  isExempt?: () => boolean;
}) {
  // Lưu ở localStorage để các tab dùng chung: thao tác ở một tab giữ phiên cho mọi tab.
  const key = `examai-last-activity-${audience}`;
  let memory = Date.now();
  let lastPing = memory;
  let done = false;

  const read = () => {
    try { return Number(localStorage.getItem(key)) || memory; } catch { return memory; }
  };
  const write = (now: number) => {
    memory = now;
    try { localStorage.setItem(key, String(now)); } catch { /* trình duyệt chặn lưu trữ: chỉ tính trong tab này */ }
  };
  const stop = () => {
    done = true;
    window.clearInterval(timer);
    for (const name of EVENTS) window.removeEventListener(name, onActivity, true);
    document.removeEventListener('visibilitychange', check);
  };
  function check() {
    if (done) return;
    if (isExempt?.()) { write(Date.now()); return; }
    if (Date.now() - read() < IDLE_MINUTES[audience] * 60_000) return;
    stop();
    onIdle();
  }
  function onActivity() {
    // Kiểm hạn trước khi ghi: máy vừa ngủ dậy thì cú chạm đầu tiên không được hồi sinh phiên đã quá hạn.
    check();
    if (done) return;
    const now = Date.now();
    if (now - memory >= 1000) write(now);
    if (now - lastPing >= PING_MS) { lastPing = now; keepAlive(); }
  }

  write(memory);
  const timer = window.setInterval(check, CHECK_MS);
  for (const name of EVENTS) window.addEventListener(name, onActivity, true);
  document.addEventListener('visibilitychange', check);
  return stop;
}
