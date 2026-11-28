import { hash, verify } from 'argon2';
import { describe, expect, it, vi } from 'vitest';
import { AuthService } from './auth.service';

describe('changePassword', () => {
  const actor = { id: 'student-1', role: 'STUDENT' as const, email: 's@example.com', displayName: 'Sinh viên', canReviewQuestions: false };
  const input = { currentPassword: 'OldPass123!', newPassword: 'NewPass123!', confirmPassword: 'NewPass123!' };

  it('requires the old password and matching confirmation', async () => {
    const prisma = { user: { findUnique: vi.fn().mockResolvedValue({ passwordHash: await hash(input.currentPassword) }) } };
    const service = new AuthService(prisma as never);
    await expect(service.changePassword(actor, { ...input, currentPassword: 'wrong' })).rejects.toThrow('Mật khẩu cũ không đúng');
    await expect(service.changePassword(actor, { ...input, confirmPassword: 'different' })).rejects.toThrow('không khớp');
    expect(prisma.user.findUnique).toHaveBeenCalledTimes(1);
  });

  it('stores the new hash and revokes all sessions', async () => {
    const update = vi.fn();
    const updateMany = vi.fn();
    const prisma = {
      user: { findUnique: vi.fn().mockResolvedValue({ passwordHash: await hash(input.currentPassword) }), update },
      session: { updateMany },
      $transaction: async (callback: (tx: unknown) => Promise<void>) => callback(prisma),
    };
    await new AuthService(prisma as never).changePassword(actor, input);
    expect(await verify(update.mock.calls[0][0].data.passwordHash, input.newPassword)).toBe(true);
    expect(updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { userId: actor.id, revokedAt: null } }));
  });
});

describe('changePassword từ chối mật khẩu yếu', () => {
  it.each(['Password1!', '12345678', 'Demo123!'])('%s', async (newPassword) => {
    const prisma = { user: { findUnique: vi.fn() } };
    await expect(new AuthService(prisma as never).changePassword({ id: 's', role: 'STUDENT', email: 's@example.com', displayName: 'S', canReviewQuestions: false } as never,
      { currentPassword: 'OldPass123!', newPassword, confirmPassword: newPassword })).rejects.toThrow();
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
  });
});
