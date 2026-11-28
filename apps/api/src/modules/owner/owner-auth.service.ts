import { Injectable, UnauthorizedException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { hash, verify } from 'argon2';
import { createHash, randomBytes } from 'node:crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { retryOnTransactionConflict } from '../../shared/transaction-conflict';
import { decryptSecret, verifyTotp } from './totp';
import { loginLimiter } from '../../shared/login-guard';

const digest = (token: string) => createHash('sha256').update(token).digest('hex');
// Hash giả để thời gian phản hồi không lộ email nào là Admin (luôn chạy argon2 đúng một lần).
let dummyHash: Promise<string> | undefined;
const sessionHours = () => Math.min(12, Math.max(1, Number(process.env.OWNER_SESSION_TTL_HOURS ?? 4) || 4));
@Injectable()
export class OwnerAuthService {
  constructor(private readonly prisma: PrismaService) {}

  async login(email: string, password: string) {
    const normalized = email.trim().toLowerCase();
    // Bộ đếm riêng với app: dò mật khẩu Admin không làm khóa đăng nhập app của cùng email và ngược lại.
    const limiterKey = `owner:${normalized}`;
    loginLimiter.assertAllowed(limiterKey);
    const user = await this.prisma.user.findUnique({ where: { email: normalized }, include: { ownerTotp: true } });
    dummyHash ??= hash(randomBytes(16).toString('hex'));
    const passwordOk = await verify(user?.passwordHash ?? await dummyHash, password);
    if (!user || !passwordOk || user.role !== 'OWNER' || user.status !== 'ACTIVE' || !user.ownerTotp) {
      loginLimiter.recordFailure(limiterKey);
      throw new UnauthorizedException('Email hoặc mật khẩu không đúng');
    }
    loginLimiter.reset(limiterKey);
    const challenge = randomBytes(32).toString('base64url');
    await this.prisma.$transaction(async (tx) => {
      await tx.ownerLoginChallenge.deleteMany({ where: { userId: user.id, expiresAt: { lte: new Date() } } });
      await tx.ownerLoginChallenge.create({ data: { userId: user.id, tokenHash: digest(challenge), expiresAt: new Date(Date.now() + 300_000) } });
    });
    return { challenge, expiresIn: 300 };
  }

  async consumeTotp(tx: Prisma.TransactionClient, userId: string, code: string): Promise<boolean> {
    await tx.$queryRaw`SELECT "userId" FROM "OwnerTotp" WHERE "userId" = ${userId}::uuid FOR UPDATE`;
    const record = await tx.ownerTotp.findUnique({ where: { userId } });
    if (!record) return false;
    const step = verifyTotp(decryptSecret(record.secretEnc), code, record.lastUsedStep);
    if (step === null) return false;
    await tx.ownerTotp.update({ where: { userId }, data: { lastUsedStep: step, confirmedAt: record.confirmedAt ?? new Date() } });
    return true;
  }

  async verifyChallenge(challenge: string, code: string) {
    const token = randomBytes(32).toString('base64url');
    const csrf = randomBytes(24).toString('base64url');
    const expiresAt = new Date(Date.now() + sessionHours() * 3_600_000);
    const result = await retryOnTransactionConflict(() => this.prisma.$transaction(async (tx) => {
      const tokenHash = digest(challenge);
      await tx.$queryRaw`SELECT "id" FROM "OwnerLoginChallenge" WHERE "tokenHash" = ${tokenHash} FOR UPDATE`;
      const pending = await tx.ownerLoginChallenge.findUnique({ where: { tokenHash }, include: { user: true } });
      if (!pending || pending.expiresAt <= new Date() || pending.attempts >= 5 || pending.user.role !== 'OWNER' || pending.user.status !== 'ACTIVE') return null;
      let accepted = await this.consumeTotp(tx, pending.userId, code);
      if (!accepted && /^[a-f0-9]{24}$/.test(code)) {
        const enrollment = await tx.ownerTotp.findUnique({ where: { userId: pending.userId } });
        // Recovery never bypasses initial authenticator enrollment.
        if (enrollment?.confirmedAt) {
          const recovery = await tx.ownerRecoveryCode.findMany({ where: { userId: pending.userId, usedAt: null } });
          for (const entry of recovery) {
            if (await verify(entry.codeHash, code)) {
              accepted = (await tx.ownerRecoveryCode.updateMany({ where: { id: entry.id, usedAt: null }, data: { usedAt: new Date() } })).count === 1;
              break;
            }
          }
        }
      }
      if (!accepted) {
        await tx.ownerLoginChallenge.update({ where: { id: pending.id }, data: { attempts: { increment: 1 } } });
        return null;
      }
      await tx.ownerLoginChallenge.delete({ where: { id: pending.id } });
      await tx.session.create({ data: { userId: pending.userId, tokenHash: digest(token), expiresAt, audience: 'OWNER' } });
      const { id, email, displayName, role, mustChangePassword } = pending.user;
      return { id, email, displayName, role, mustChangePassword };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 15_000 }));
    if (!result) throw new UnauthorizedException('Mã xác thực không hợp lệ hoặc đã hết hạn');
    return { user: result, token, csrf, expiresAt };
  }
}
