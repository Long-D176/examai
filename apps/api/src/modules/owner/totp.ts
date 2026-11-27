import { createCipheriv, createDecipheriv, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export function base32Encode(bytes: Buffer): string {
  let bits = 0, value = 0, output = '';
  for (const byte of bytes) {
    value = (value << 8) | byte; bits += 8;
    while (bits >= 5) { bits -= 5; output += alphabet[(value >>> bits) & 31]; }
  }
  if (bits) output += alphabet[(value << (5 - bits)) & 31];
  return output;
}
export function base32Decode(input: string): Buffer {
  const text = input.toUpperCase().replace(/=+$/, '');
  if (!text || /[^A-Z2-7]/.test(text)) throw new Error('Invalid base32');
  let bits = 0, value = 0;
  const bytes: number[] = [];
  for (const char of text) {
    value = (value << 5) | alphabet.indexOf(char); bits += 5;
    if (bits >= 8) { bits -= 8; bytes.push((value >>> bits) & 255); }
  }
  const result = Buffer.from(bytes);
  if (base32Encode(result) !== text) throw new Error('Invalid base32');
  return result;
}
export function hotp(secret: Buffer, step: number, digits: 6 | 8 = 6): string {
  if (!Number.isSafeInteger(step) || step < 0) throw new Error('Invalid step');
  const counter = Buffer.alloc(8); counter.writeBigUInt64BE(BigInt(step));
  const digest = createHmac('sha1', secret).update(counter).digest();
  const offset = digest[19] & 15;
  return ((digest.readUInt32BE(offset) & 0x7fffffff) % (10 ** digits)).toString().padStart(digits, '0');
}
export function totp(secret: string, seconds = Date.now() / 1000, digits: 6 | 8 = 6): string {
  return hotp(base32Decode(secret), Math.floor(seconds / 30), digits);
}
/** Return the accepted counter; callers must atomically persist it before granting access. */
export function verifyTotp(secret: string, code: string, lastUsedStep: number | null, seconds = Date.now() / 1000): number | null {
  if (!/^\d{6}$/.test(code)) return null;
  const current = Math.floor(seconds / 30);
  for (const step of [current, current - 1, current + 1]) {
    if (step < 0 || (lastUsedStep !== null && step <= lastUsedStep)) continue;
    if (timingSafeEqual(Buffer.from(hotp(base32Decode(secret), step)), Buffer.from(code))) return step;
  }
  return null;
}
export function ownerTotpKey(value = process.env.OWNER_TOTP_KEY): Buffer {
  if (!value || !/^[A-Za-z0-9+/]{43}=$/.test(value)) throw new Error('OWNER_TOTP_KEY must be 32 bytes in base64');
  const key = Buffer.from(value, 'base64');
  if (key.length !== 32 || key.toString('base64') !== value) throw new Error('Invalid OWNER_TOTP_KEY');
  return key;
}
export function encryptSecret(secret: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', ownerTotpKey(), iv, { authTagLength: 16 });
  cipher.setAAD(Buffer.from('ExamAI:OwnerTotp:v1'));
  const ciphertext = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
  return ['v1', iv.toString('base64'), cipher.getAuthTag().toString('base64'), ciphertext.toString('base64')].join('.');
}
export function decryptSecret(value: string): string {
  const [version, iv, tag, ciphertext, extra] = value.split('.');
  if (version !== 'v1' || !iv || !tag || !ciphertext || extra) throw new Error('Invalid encrypted secret');
  // Cố định tag 16 byte: không chấp nhận tag ngắn hơn (chống giả mạo ciphertext GCM).
  const authTag = Buffer.from(tag, 'base64');
  if (authTag.length !== 16) throw new Error('Invalid encrypted secret');
  const decipher = createDecipheriv('aes-256-gcm', ownerTotpKey(), Buffer.from(iv, 'base64'), { authTagLength: 16 });
  decipher.setAAD(Buffer.from('ExamAI:OwnerTotp:v1'));
  decipher.setAuthTag(authTag);
  return Buffer.concat([decipher.update(Buffer.from(ciphertext, 'base64')), decipher.final()]).toString('utf8');
}
