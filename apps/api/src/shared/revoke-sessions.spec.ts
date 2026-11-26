import { describe, it, expect, vi } from 'vitest';
import { confirmSessionRevocation, revokeAllSessions } from './revoke-sessions';
describe('Thu hồi toàn bộ phiên khi xử lý sự cố', () => {
  it('bắt buộc cờ xác nhận rõ ràng trước truy cập DB', () => {
    expect(() => confirmSessionRevocation([])).toThrow('confirm-revoke-all-sessions');
    expect(() => confirmSessionRevocation(['--confirm-revoke-all-sessions', 'extra'])).toThrow();
    expect(() => confirmSessionRevocation(['--confirm-revoke-all-sessions'])).not.toThrow();
  });
  it('chỉ cập nhật session chưa thu hồi, không đọc/in token', async () => {
    const updateMany = vi.fn().mockResolvedValue({ count: 3 });
    const now = new Date(123456);
    expect(await revokeAllSessions({ session: { updateMany } }, now)).toEqual({ count: 3 });
    expect(updateMany).toHaveBeenCalledExactlyOnceWith({ where: { revokedAt: null }, data: { revokedAt: now } });
  });
});
