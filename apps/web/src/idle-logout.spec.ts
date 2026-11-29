import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SESSION_IDLE_MINUTES } from '../../api/src/shared/session-idle';
import { IDLE_MINUTES, startIdleLogout } from './idle-logout';

const minute = 60_000;

describe('tự đăng xuất khi không thao tác', () => {
  let events: EventTarget;
  let store: Map<string, string>;
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date('2026-11-29T08:00:00Z') });
    events = new EventTarget();
    store = new Map();
    vi.stubGlobal('window', Object.assign(events, { setInterval, clearInterval }));
    vi.stubGlobal('document', new EventTarget());
    vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) });
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  const start = (extra: { isExempt?: () => boolean } = {}) => {
    const onIdle = vi.fn();
    const keepAlive = vi.fn();
    const stop = startIdleLogout({ audience: 'APP', onIdle, keepAlive, ...extra });
    return { onIdle, keepAlive, stop };
  };
  const touch = () => events.dispatchEvent(new Event('keydown'));

  it('dùng cùng thời hạn với server', () => {
    expect(IDLE_MINUTES).toEqual(SESSION_IDLE_MINUTES);
  });

  it('đăng xuất đúng một lần sau 30 phút không thao tác', async () => {
    const { onIdle } = start();
    await vi.advanceTimersByTimeAsync(29 * minute);
    expect(onIdle).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2 * minute);
    expect(onIdle).toHaveBeenCalledTimes(1);
  });

  it('thao tác kéo dài phiên và báo server tối đa một lần mỗi phút', async () => {
    const { onIdle, keepAlive } = start();
    await vi.advanceTimersByTimeAsync(20 * minute);
    touch();
    touch();
    expect(keepAlive).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(20 * minute);
    expect(onIdle).not.toHaveBeenCalled();
  });

  it('thao tác ở tab khác cũng giữ phiên', async () => {
    const { onIdle } = start();
    await vi.advanceTimersByTimeAsync(20 * minute);
    store.set('examai-last-activity-APP', String(Date.now()));
    await vi.advanceTimersByTimeAsync(20 * minute);
    expect(onIdle).not.toHaveBeenCalled();
  });

  it('máy ngủ quá hạn: cú chạm đầu tiên đăng xuất chứ không gia hạn', () => {
    const { onIdle, keepAlive } = start();
    vi.setSystemTime(Date.now() + 45 * minute);
    touch();
    expect(onIdle).toHaveBeenCalledTimes(1);
    expect(keepAlive).not.toHaveBeenCalled();
  });

  it('không đăng xuất trong phòng thi', async () => {
    const { onIdle } = start({ isExempt: () => true });
    await vi.advanceTimersByTimeAsync(120 * minute);
    expect(onIdle).not.toHaveBeenCalled();
  });

  it('dừng thì không còn đăng xuất', async () => {
    const { onIdle, stop } = start();
    stop();
    await vi.advanceTimersByTimeAsync(60 * minute);
    expect(onIdle).not.toHaveBeenCalled();
  });
});
