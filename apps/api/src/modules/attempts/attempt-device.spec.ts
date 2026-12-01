import { afterEach, expect, it, vi } from 'vitest';
import { deviceFamily } from '../proctoring/net';
import { hashDevice, issueDeviceCookie } from './attempt-device';

afterEach(() => vi.unstubAllEnvs());

it('hashes a valid device token deterministically and rejects malformed values', () => {
  const token = 'a'.repeat(64);
  expect(hashDevice(token)).toBe('ffe054fe7ae0cb6dc65c3af9b61d5209f439851db43d0ba5997337df154668eb');
  expect(hashDevice('b'.repeat(64))).not.toBe(hashDevice(token));
  for (const malformed of [null, undefined, [], 1, 'short', 'z'.repeat(64), token + '0']) {
    expect(hashDevice(malformed)).toBeNull();
  }
});

it.each([false, true])('issues a host-only persistent HTTP-only cookie (HTTPS=%s)', (secure) => {
  vi.stubEnv('COOKIE_SECURE', 'false');
  const cookie = vi.fn();
  issueDeviceCookie({ secure } as never, { cookie } as never);
  expect(cookie).toHaveBeenCalledWith('examai_device', expect.stringMatching(/^[a-f0-9]{64}$/), {
    secure, httpOnly: true, sameSite: 'lax', path: '/api', maxAge: 365 * 24 * 60 * 60 * 1000,
  });
  const [, token] = cookie.mock.calls[0];
  issueDeviceCookie({ secure, cookies: { examai_device: token } } as never, { cookie } as never);
  expect(cookie).toHaveBeenCalledTimes(1);
});

it('summarizes a user agent without the version or unrelated details', () => {
  expect(deviceFamily('Mozilla/5.0 (Windows NT 10.0) Chrome/131 Safari/537.36 Edg/131')).toBe('edge/windows/desktop');
  expect(deviceFamily('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile/15E148 Safari/604.1')).toBe('safari/ios/mobile');
  expect(deviceFamily(null)).toBe('unknown');
});
