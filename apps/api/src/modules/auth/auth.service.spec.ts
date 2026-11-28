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

describe('AuthService chống dò tài khoản', () => {
  it('email không tồn tại và email Admin vẫn chạy argon2, cùng thông báo lỗi', async () => {
    const ownerHash = await hash('OwnerPass123!');
    const lookup = vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce({ id: 'o', email: 'owner@example.com', passwordHash: ownerHash, role: 'OWNER', status: 'ACTIVE' });
    const service = new AuthService({ user: { findUnique: lookup }, session: { create: vi.fn() } } as never);
    const started = Date.now();
    await expect(service.login('missing-timing@example.com', 'Whatever123!')).rejects.toThrow('Email hoặc mật khẩu không đúng');
    // argon2 mặc định mất hàng chục ms; trả lỗi ngay (không hash) sẽ dưới 5 ms.
    expect(Date.now() - started).toBeGreaterThan(5);
    await expect(service.login('owner@example.com', 'OwnerPass123!')).rejects.toThrow('Email hoặc mật khẩu không đúng');
  });

  it('chặn tài khoản sau nhiều lần nhập sai, không phụ thuộc IP', async () => {
    const passwordHash = await hash('Right123!x');
    const user = { id: 'u', email: 'spray-target@example.com', displayName: 'U', passwordHash, role: 'STUDENT', status: 'ACTIVE', canReviewQuestions: false, mustChangePassword: false };
    const service = new AuthService({ user: { findUnique: vi.fn().mockResolvedValue(user) }, session: { create: vi.fn() } } as never);
    for (let i = 0; i < 20; i++) await expect(service.login(user.email, `Wrong${i}pass`)).rejects.toThrow('Email hoặc mật khẩu không đúng');
    await expect(service.login(user.email, 'Right123!x')).rejects.toThrow('tạm thời bị chặn');
  }, 30_000);
});
