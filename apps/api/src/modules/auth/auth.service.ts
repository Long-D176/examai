import { BadRequestException, Injectable, UnauthorizedException } from '@nestjs/common';
import { hash, verify } from 'argon2';
import { createHash, randomBytes } from 'node:crypto';
import { PrismaService } from '../../prisma/prisma.service';
import type { AuthUser } from '../../shared/auth.types';
import type { ChangePasswordDto } from './dto';
import { recordLoginFailure } from '../../shared/login-metrics';
import { dummyPasswordHash, loginLimiter } from '../../shared/login-guard';
import { weakPasswordReason } from '../../shared/password-policy';

@Injectable()
export class AuthService {
  constructor(private readonly prisma: PrismaService) {}

  async login(email: string, password: string) {
    const normalized = email.trim().toLocaleLowerCase('vi');
    loginLimiter.assertAllowed(normalized);
    const user = await this.prisma.user.findUnique({ where: { email: normalized } });
    // Luôn chạy argon2 đúng một lần (hash giả khi không có email): thời gian phản hồi không lộ email nào tồn tại,
    // kể cả email của Admin (OWNER bị từ chối ở đây sau khi đã kiểm mật khẩu).
    const passwordOk = await verify(user?.passwordHash ?? await dummyPasswordHash(), password);
    if (!user || !passwordOk || user.role === 'OWNER') {
      recordLoginFailure();
      loginLimiter.recordFailure(normalized);
      throw new UnauthorizedException('Email hoặc mật khẩu không đúng');
    }
    loginLimiter.reset(normalized);
    if (user.status === 'LOCKED') {
      recordLoginFailure();
      throw new UnauthorizedException('Tài khoản đã bị khóa, hãy liên hệ với đội kỹ thuật');
    }
    const token = randomBytes(32).toString('base64url');
    const csrf = randomBytes(24).toString('base64url');
    const hours = Number(process.env.SESSION_TTL_HOURS ?? 12);
    const expiresAt = new Date(Date.now() + hours * 3_600_000);
    await this.prisma.session.create({
      data: { userId: user.id, tokenHash: this.hashToken(token), expiresAt },
    });
    return {
      token,
      csrf,
      expiresAt,
      user: {
        id: user.id,
        email: user.email,
        displayName: user.displayName,
        role: user.role,
        canReviewQuestions: user.canReviewQuestions,
        mustChangePassword: user.mustChangePassword,
      },
    };
  }

  async logout(token?: string) {
    if (!token) return;
    await this.prisma.session.updateMany({
      where: { tokenHash: this.hashToken(token), revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  async changePassword(actor: AuthUser, dto: ChangePasswordDto) {
    if (dto.newPassword !== dto.confirmPassword)
      throw new BadRequestException('Xác nhận mật khẩu mới không khớp');
    if (dto.currentPassword === dto.newPassword)
      throw new BadRequestException('Mật khẩu mới phải khác mật khẩu cũ');
    const weak = weakPasswordReason(dto.newPassword, actor.email);
    if (weak) throw new BadRequestException(weak);
    const user = await this.prisma.user.findUnique({ where: { id: actor.id } });
    if (!user || !(await verify(user.passwordHash, dto.currentPassword)))
      throw new UnauthorizedException('Mật khẩu cũ không đúng');
    const passwordHash = await hash(dto.newPassword);
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id: actor.id }, data: { passwordHash, mustChangePassword: false } });
      await tx.session.updateMany({ where: { userId: actor.id, revokedAt: null }, data: { revokedAt: new Date() } });
    });
  }

  private hashToken(token: string) {
    return createHash('sha256').update(token).digest('hex');
  }
}
