import { PrismaClient } from '@prisma/client';
import { hash } from 'argon2';
import { randomBytes } from 'node:crypto';
import { base32Encode, encryptSecret, ownerTotpKey } from '../apps/api/src/modules/owner/totp';

async function main() {
  const [address, ...flags] = process.argv.slice(2);
  const email = address?.trim().toLowerCase();
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || flags.some(flag => !['--reset-password', '--reset-2fa'].includes(flag)))
    throw new Error('Invalid arguments');
  // Explicit environment only: never silently select the developer database from .env.
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL required');
  ownerTotpKey();
  if (!process.stdout.isTTY) throw new Error('Interactive terminal required');
  const db = new PrismaClient();
  try {
    const existing = await db.user.findUnique({ where: { email } });
    if (existing && (existing.role !== 'OWNER' || !flags.length)) throw new Error('Account exists');
    if (!existing && flags.length) throw new Error('Account missing');
    const password = !existing || flags.includes('--reset-password') ? randomBytes(24).toString('base64url') : null;
    const secret = !existing || flags.includes('--reset-2fa') ? base32Encode(randomBytes(20)) : null;
    const codes = secret ? Array.from({ length: 10 }, () => randomBytes(12).toString('hex')) : [];
    const codeHashes = await Promise.all(codes.map(code => hash(code)));
    const passwordHash = password ? await hash(password) : null;
    await db.$transaction(async tx => {
      const user = existing
        ? await tx.user.update({ where: { id: existing.id }, data: passwordHash ? { passwordHash, mustChangePassword: true } : {} })
        : await tx.user.create({ data: { email, displayName: 'Admin', role: 'OWNER', passwordHash: passwordHash!, mustChangePassword: true } });
      await tx.session.updateMany({ where: { userId: user.id, revokedAt: null }, data: { revokedAt: new Date() } });
      await tx.ownerLoginChallenge.deleteMany({ where: { userId: user.id } });
      if (secret) {
        const data = { secretEnc: encryptSecret(secret), confirmedAt: null, lastUsedStep: null };
        await tx.ownerTotp.upsert({ where: { userId: user.id }, create: { userId: user.id, ...data }, update: data });
        await tx.ownerRecoveryCode.deleteMany({ where: { userId: user.id } });
        await tx.ownerRecoveryCode.createMany({ data: codeHashes.map(codeHash => ({ userId: user.id, codeHash })) });
      }
      await tx.auditLog.create({ data: { actorId: user.id, action: existing ? 'Khôi phục Admin qua CLI' : 'Tạo Admin qua CLI', entityType: 'Người dùng', entityId: user.id } });
    });
    // Provisioning output only, once, to an interactive terminal; never redirect into logs.
    if (password) process.stdout.write(`Mật khẩu tạm: ${password}\n`);
    if (secret) process.stdout.write(`Secret base32: ${secret}\notpauth://totp/ExamAI:${encodeURIComponent(email)}?secret=${secret}&issuer=ExamAI\nMã khôi phục (mỗi mã dùng một lần):\n${codes.join('\n')}\n`);
  } finally { await db.$disconnect(); }
}
main().catch(() => {
  process.stderr.write('Không tạo/khôi phục được Admin. Kiểm tra terminal, DATABASE_URL, OWNER_TOTP_KEY, email và cờ --reset-password / --reset-2fa.\n');
  process.exitCode = 1;
});
