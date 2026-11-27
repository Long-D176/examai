import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSessionCheck, SESSION_CHANGED, SESSION_EXPIRED } from './session';
import type { User } from './types';

const user = { id: 'admin', role: 'TECHNICIAN' } as User;
afterEach(() => vi.restoreAllMocks());

describe('session checks', () => {
  it.each([{ ...user, id: 'another-admin' }, { ...user, role: 'LECTURER' } as User])('rejects changed identity or role', async (other) => {
    const invalid = vi.fn();
    const session = createSessionCheck(user, async () => ({ user: other }), invalid);
    await session.check(403);
    expect(invalid).toHaveBeenCalledExactlyOnceWith(SESSION_CHANGED);
  });

  it('keeps the same user on a real 403', async () => {
    const invalid = vi.fn();
    await createSessionCheck(user, async () => ({ user }), invalid).check(403);
    expect(invalid).not.toHaveBeenCalled();
  });

  it('expires on 401 even if me succeeds', async () => {
    const invalid = vi.fn();
    await createSessionCheck(user, async () => ({ user }), invalid).check(401);
    expect(invalid).toHaveBeenCalledExactlyOnceWith(SESSION_EXPIRED);
  });

  it('expires when me fails', async () => {
    const invalid = vi.fn();
    await createSessionCheck(user, async () => { throw new Error('offline'); }, invalid).check();
    expect(invalid).toHaveBeenCalledExactlyOnceWith(SESSION_EXPIRED);
  });

  it('deduplicates concurrent focus and API checks, including a later 401', async () => {
    let resolve!: (value: { user: User }) => void;
    const read = vi.fn(() => new Promise<{ user: User }>((done) => { resolve = done; }));
    const invalid = vi.fn();
    const session = createSessionCheck(user, read, invalid);
    const first = session.check();
    expect(session.check(403)).toBe(first);
    expect(session.check(401)).toBe(first);
    resolve({ user });
    await first;
    expect(read).toHaveBeenCalledTimes(1);
    expect(invalid).toHaveBeenCalledExactlyOnceWith(SESSION_EXPIRED);
  });

  it('throttles tab events for five seconds but never throttles API errors', async () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(0);
    const read = vi.fn(async () => ({ user }));
    const session = createSessionCheck(user, read, vi.fn());
    await session.check();
    now.mockReturnValue(4999);
    await session.check();
    expect(read).toHaveBeenCalledTimes(1);
    now.mockReturnValue(5000);
    await session.check();
    await session.check(403);
    expect(read).toHaveBeenCalledTimes(3);
  });

  it('ignores pending results after cleanup and does not check again', async () => {
    let resolve!: (value: { user: User }) => void;
    const read = vi.fn(() => new Promise<{ user: User }>((done) => { resolve = done; }));
    const invalid = vi.fn();
    const session = createSessionCheck(user, read, invalid);
    const pending = session.check();
    session.stop();
    resolve({ user: { ...user, id: 'other' } });
    await pending;
    await session.check(401);
    expect(invalid).not.toHaveBeenCalled();
    expect(read).toHaveBeenCalledTimes(1);
  });
});
