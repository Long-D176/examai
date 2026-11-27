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
