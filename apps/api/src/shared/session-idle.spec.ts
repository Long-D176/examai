import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthGuard } from './auth.guard';
import { OwnerGuard } from './owner.guard';

const context = (cookies: Record<string, string>) => ({
  switchToHttp: () => ({ getRequest: () => ({ cookies }) }),
  getClass: () => ({ name: 'X' }), getHandler: () => ({ name: 'y' }),
}) as never;
const user = { id: 'u1', status: 'ACTIVE', mustChangePassword: false, ownerTotp: { confirmedAt: new Date() } };
const now = new Date('2026-11-29T08:00:00Z');
const minutesAgo = (n: number) => new Date(now.getTime() - n * 60_000);

describe.each([
  ['APP', AuthGuard, { examai_session: 'token' }, 'STUDENT', 30],
  ['OWNER', OwnerGuard, { examai_owner_session: 'token' }, 'OWNER', 15],
] as const)('phiên không hoạt động (%s)', (audience, Guard, cookies, role, idle) => {
  afterEach(() => vi.useRealTimers());

  function run(lastSeenAt: Date) {
    vi.useFakeTimers({ now });
    const updateMany = vi.fn();
    // Giả lập đúng điều kiện lọc của DB: phiên quá hạn không hoạt động thì không được trả về.
    const findFirst = vi.fn(async ({ where }) => lastSeenAt > where.lastSeenAt.gt
      ? { id: 's1', audience, lastSeenAt, user: { ...user, role } } : null);
    const guard = new Guard({ session: { findFirst, updateMany } } as never);
    return { result: guard.canActivate(context(cookies)), updateMany };
  }

  it('từ chối phiên đã quá thời gian không hoạt động', async () => {
    const { result, updateMany } = run(minutesAgo(idle + 1));
    await expect(result).rejects.toThrow('Phiên không hợp lệ');
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('chấp nhận phiên còn hoạt động và ghi lại mốc mới', async () => {
    const { result, updateMany } = run(minutesAgo(idle - 1));
    await expect(result).resolves.toBe(true);
    expect(updateMany).toHaveBeenCalledWith({ where: { id: 's1' }, data: { lastSeenAt: now } });
  });

  it('không ghi lại khi mốc mới được cập nhật dưới một phút', async () => {
    const { result, updateMany } = run(minutesAgo(0.5));
    await expect(result).resolves.toBe(true);
    expect(updateMany).not.toHaveBeenCalled();
  });
});
