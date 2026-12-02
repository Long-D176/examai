import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { User } from './types';
import { SESSION_CHANGED, SESSION_EXPIRED } from './session';

const user = { id: 'admin', role: 'TECHNICIAN' } as User;
beforeEach(() => {
  vi.resetModules();
  vi.stubGlobal('document', { cookie: '' });
});
afterEach(() => vi.unstubAllGlobals());
const response = (status: number, data: unknown) => new Response(JSON.stringify(data), { status });

it('viết lỗi mạng bằng tiếng Việt và chỉ dọn sau online cùng yêu cầu thành công', async () => {
  const fetch = vi.fn().mockRejectedValueOnce(new TypeError('Failed to fetch'))
    .mockResolvedValueOnce(response(200, {})).mockResolvedValueOnce(response(500, {})).mockResolvedValueOnce(response(200, {}));
  const browser = new EventTarget();
  vi.stubGlobal('window', browser);
  vi.stubGlobal('fetch', fetch);
  const { api, NETWORK_ERROR_MESSAGE, watchRequestRecovery } = await import('./api');
  const recovered = vi.fn();
  const stop = watchRequestRecovery(recovered);
  await expect(api('/exams')).rejects.toMatchObject({ code: 'NETWORK_UNAVAILABLE', message: NETWORK_ERROR_MESSAGE });
  await api('/exams');
  expect(recovered).not.toHaveBeenCalled();
  browser.dispatchEvent(new Event('online'));
  await expect(api('/exams')).rejects.toMatchObject({ status: 500 });
  expect(recovered).not.toHaveBeenCalled();
  await api('/exams');
  expect(recovered).toHaveBeenCalledOnce();
  stop();
});

describe('api session callback', () => {
  it('đọc cookie CSRF Host sau khi tải lại trang HTTPS', async () => {
    vi.stubGlobal('document', { cookie: 'examai_csrf=stale-dev-token; __Host-examai_csrf=secure-token' });
    const fetch = vi.fn().mockResolvedValue(response(200, {}));
    vi.stubGlobal('fetch', fetch);
    const { api } = await import('./api');
    await api('/auth/logout', { method: 'POST' });
    expect(fetch.mock.calls[0][1].headers['x-csrf-token']).toBe('secure-token');
  });
  it.each([401, 403])('checks me once without recursion when %s and me fails', async (status) => {
    const fetch = vi.fn().mockResolvedValueOnce(response(status, { message: 'original' }))
      .mockResolvedValueOnce(response(401, {}));
    vi.stubGlobal('fetch', fetch);
    const { api, watchSession } = await import('./api');
    const invalid = vi.fn();
    watchSession(user, invalid);
    await expect(api('/users')).rejects.toMatchObject({ message: 'original', status });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch.mock.calls[1][0]).toBe('/api/v1/auth/me');
    expect(invalid).toHaveBeenCalledExactlyOnceWith(SESSION_EXPIRED);
  });

  it.each([false, true])('preserves the original 403 and reports only changed users: %s', async (changed) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(response(403, { message: 'Không có quyền truy cập', code: 'FORBIDDEN' }))
      .mockResolvedValueOnce(response(200, { user: changed ? { ...user, id: 'lecturer', role: 'LECTURER' } : user })));
    const { api, watchSession } = await import('./api');
    const invalid = vi.fn();
    watchSession(user, invalid);
    await expect(api('/users')).rejects.toMatchObject({ status: 403, message: 'Không có quyền truy cập', code: 'FORBIDDEN' });
    if (changed) expect(invalid).toHaveBeenCalledExactlyOnceWith(SESSION_CHANGED);
    else expect(invalid).not.toHaveBeenCalled();
  });

  it('does not check failed login or non-auth errors without an active session', async () => {
    const fetch = vi.fn().mockResolvedValue(response(401, { message: 'Sai mật khẩu' }));
    vi.stubGlobal('fetch', fetch);
    const { api } = await import('./api');
    await expect(api('/auth/login')).rejects.toThrow('Sai mật khẩu');
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});

describe('xác nhận cảnh báo trùng lịch thi', () => {
  const exam = { title: 'Thi Mạng máy tính', opensAt: '2026-12-01T01:00:00Z', closesAt: '2026-12-01T02:00:00Z' };
  const conflicts = [
    { studentName: 'Nguyễn An', studentCode: 'SV01', exam },
    { lecturerName: 'Cô Lan', exam },
  ];

  it('chuyển trùng lịch công bố cho giao diện và giữ nguyên mã xem trước khi gửi lại', async () => {
    const message = 'Có thí sinh và giảng viên bị trùng lịch thi.';
    const fetch = vi.fn().mockResolvedValueOnce(response(409, { message, code: 'EXAM_SCHEDULE_CONFLICT', details: { conflicts } }))
      .mockResolvedValueOnce(response(201, { status: 'PUBLISHED' }));
    vi.stubGlobal('fetch', fetch);
    const { api, ApiRequestError, scheduleConflicts, watchRequestConflicts } = await import('./api');
    const show = vi.fn();
    watchRequestConflicts(show);
    const path = '/exams/draft/publish';
    const previewToken = 'đã-xem-trước';
    const error = await api(path, { method: 'POST', body: JSON.stringify({ previewToken }) }).catch((cause) => cause);
    expect(error).toMatchObject({ code: 'EXAM_SCHEDULE_CONFLICT' });
    if (!(error instanceof ApiRequestError)) throw new Error('Thiếu lỗi trùng lịch');
    expect(show).not.toHaveBeenCalled();
    expect(scheduleConflicts(error)).toEqual([expect.stringContaining('Nguyễn An (SV01)'), expect.stringContaining('Giảng viên Cô Lan')]);
    await expect(api(path, { method: 'POST', body: JSON.stringify({ previewToken, confirmScheduleConflicts: true }) })).resolves.toEqual({ status: 'PUBLISHED' });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(JSON.parse(fetch.mock.calls[1][1].body)).toEqual({ previewToken, confirmScheduleConflicts: true });
  });

  it('giữ nguyên yêu cầu giao ra đề khi người dùng hủy xác nhận', async () => {
    const fetch = vi.fn().mockResolvedValue(response(409, { code: 'LECTURER_SCHEDULE_CONFLICT', details: { conflicts: [conflicts[1]] } }));
    vi.stubGlobal('fetch', fetch);
    const { api, watchRequestConflicts } = await import('./api');
    watchRequestConflicts(({ settle }) => settle(false));
    await expect(api('/exams/draft/author', { method: 'PUT', body: '{}' })).rejects.toMatchObject({ code: 'CANCELLED' });
    expect(fetch).toHaveBeenCalledOnce();
  });
});
