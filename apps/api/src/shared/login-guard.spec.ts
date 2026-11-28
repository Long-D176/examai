import { describe, expect, it } from 'vitest';
import { AccountLoginLimiter } from './login-guard';
import { weakPasswordReason } from './password-policy';

describe('Giới hạn nhập sai theo tài khoản', () => {
  it('chặn sau ngưỡng, kể cả lần nhập đúng, và mở lại sau cửa sổ', () => {
    const limiter = new AccountLoginLimiter(3, 1000);
    for (let i = 0; i < 3; i++) { limiter.assertAllowed('a@x', 0); limiter.recordFailure('a@x', i); }
    expect(() => limiter.assertAllowed('a@x', 500)).toThrow('tạm thời bị chặn');
    expect(() => limiter.assertAllowed('b@x', 500)).not.toThrow();
    expect(() => limiter.assertAllowed('a@x', 1000)).not.toThrow();
  });
  it('đăng nhập đúng trước ngưỡng thì xóa bộ đếm', () => {
    const limiter = new AccountLoginLimiter(2, 1000);
    limiter.recordFailure('a@x', 0); limiter.reset('a@x'); limiter.recordFailure('a@x', 1);
    expect(() => limiter.assertAllowed('a@x', 2)).not.toThrow();
  });
  it('giới hạn bộ nhớ khi bị dò ồ ạt nhiều email', () => {
    const limiter = new AccountLoginLimiter(1, 60_000, 100);
    for (let i = 0; i < 1000; i++) limiter.recordFailure(`u${i}@x`, i);
    expect((limiter as unknown as { entries: Map<string, unknown> }).entries.size).toBeLessThanOrEqual(100);
    expect(() => limiter.assertAllowed('u999@x', 1000)).toThrow();
  });
});

describe('Chính sách mật khẩu mới', () => {
  it.each(['Password1!', 'matkhau123', 'Demo123!', '12345678', '20051129', 'aaaaaaaa', 'Examai2026'])('từ chối %s', (password) => {
    expect(weakPasswordReason(password)).not.toBeNull();
  });
  it('từ chối mật khẩu chứa tên email', () => {
    expect(weakPasswordReason('nguyenvana2026', 'nguyenvana@example.com')).toContain('email');
  });
  it.each(['NewPass123!', 'Changed123!', 'Tre-xanh-7-ngon'])('chấp nhận %s', (password) => {
    expect(weakPasswordReason(password, 'sv01@example.com')).toBeNull();
  });
});
