import { afterEach, describe, expect, it, vi } from 'vitest';
import { base32Decode, base32Encode, decryptSecret, encryptSecret, hotp, ownerTotpKey, totp, verifyTotp } from './totp';

const secret = base32Encode(Buffer.from('12345678901234567890'));
afterEach(() => vi.unstubAllEnvs());
describe('RFC 6238 Appendix B SHA1', () => {
  it.each([[59, '94287082'], [1111111109, '07081804'], [1111111111, '14050471'], [1234567890, '89005924'], [2000000000, '69279037'], [20000000000, '65353130']])('%s', (seconds, expected) => {
    expect(totp(secret, Number(seconds), 8)).toBe(expected);
  });
});
it('implements RFC 4226 counters and six digits', () => {
  ['755224', '287082', '359152', '969429', '338314', '254676', '287922', '162583', '399871', '520489'].forEach((code, step) => expect(hotp(base32Decode(secret), step)).toBe(code));
  expect(totp(secret, 59)).toBe('287082');
});
it('accepts only the ±1 window and prevents counter reuse or rollback', () => {
  for (const step of [99, 100, 101]) expect(verifyTotp(secret, hotp(base32Decode(secret), step), null, 3000)).toBe(step);
  for (const step of [98, 102]) expect(verifyTotp(secret, hotp(base32Decode(secret), step), null, 3000)).toBeNull();
  expect(verifyTotp(secret, totp(secret, 3000), 100, 3000)).toBeNull();
  expect(verifyTotp(secret, totp(secret, 2970), 100, 3000)).toBeNull();
  expect(verifyTotp(secret, '12345', null, 3000)).toBeNull();
});
it('round-trips base32 and rejects malformed encodings', () => {
  for (const text of ['f', 'fo', 'foo', 'foob', 'fooba', 'foobar']) expect(base32Decode(base32Encode(Buffer.from(text))).toString()).toBe(text);
  expect(() => base32Decode('ABC!')).toThrow();
  expect(() => base32Decode('MZ')).toThrow();
});
it('authenticates ciphertext and rejects wrong keys', () => {
  vi.stubEnv('OWNER_TOTP_KEY', Buffer.alloc(32, 1).toString('base64'));
  const encrypted = encryptSecret(secret);
  expect(encrypted).not.toContain(secret);
  expect(decryptSecret(encrypted)).toBe(secret);
  expect(encryptSecret(secret)).not.toBe(encrypted);
  const parts = encrypted.split('.'); parts[3] = Buffer.alloc(20).toString('base64');
  expect(() => decryptSecret(parts.join('.'))).toThrow();
  // Tag bị cắt ngắn (4 byte) phải bị từ chối dù phần đầu khớp.
  const short = encrypted.split('.'); short[2] = Buffer.from(short[2], 'base64').subarray(0, 4).toString('base64');
  expect(() => decryptSecret(short.join('.'))).toThrow();
  vi.stubEnv('OWNER_TOTP_KEY', Buffer.alloc(32, 2).toString('base64'));
  expect(() => decryptSecret(encrypted)).toThrow();
  expect(() => ownerTotpKey('invalid')).toThrow();
});
