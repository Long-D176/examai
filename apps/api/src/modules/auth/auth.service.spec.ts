import { hash } from 'argon2';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { AuthService } from './auth.service';

describe('AuthService', () => {
  let passwordHash = '';

  beforeAll(async () => {
    passwordHash = await hash('Demo123!');
  });

  it('returns the dedicated message when a locked user enters the correct password', async () => {
    const prisma = {
      user: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'locked-user',
          email: 'locked@example.com',
          displayName: 'Locked User',
          passwordHash,
          role: 'STUDENT',
          status: 'LOCKED',
        }),
      },
      session: { create: vi.fn() },
    };

    await expect(
      new AuthService(prisma as never).login('locked@example.com', 'Demo123!'),
    ).rejects.toThrow('Tài khoản đã bị khóa, hãy liên hệ với đội kỹ thuật');
    expect(prisma.session.create).not.toHaveBeenCalled();
  });

  it('does not reveal the locked status when the password is incorrect', async () => {
    const prisma = {
      user: {
        findUnique: vi.fn().mockResolvedValue({
          passwordHash,
          status: 'LOCKED',
        }),
      },
      session: { create: vi.fn() },
    };

    await expect(
      new AuthService(prisma as never).login('locked@example.com', 'wrong-password'),
    ).rejects.toThrow('Email hoặc mật khẩu không đúng');
  });
});
