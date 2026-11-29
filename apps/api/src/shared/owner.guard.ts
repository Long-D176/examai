import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import type { Request } from 'express';
import { PrismaService } from '../prisma/prisma.service';
import type { AuthUser } from './auth.types';
import { cookieNames } from './cookies';
import { idleCutoff, touchSession } from './session-idle';

@Injectable()
export class OwnerGuard implements CanActivate {
  constructor(private readonly prisma: PrismaService) {}
  async canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<Request & { user: AuthUser }>();
    const token: unknown = request.cookies?.[cookieNames('OWNER').session];
    if (typeof token !== 'string' || !token) throw new UnauthorizedException('Vui lòng đăng nhập');
    const session = await this.prisma.session.findFirst({
      where: { tokenHash: createHash('sha256').update(token).digest('hex'), audience: 'OWNER', revokedAt: null, expiresAt: { gt: new Date() }, lastSeenAt: { gt: idleCutoff('OWNER') } },
      include: { user: { include: { ownerTotp: true } } },
    });
    if (!session || session.user.role !== 'OWNER' || session.user.status !== 'ACTIVE' || !session.user.ownerTotp?.confirmedAt)
      throw new UnauthorizedException('Phiên không hợp lệ');
    await touchSession(this.prisma, session);
    const { id, email, displayName, role, canReviewQuestions, mustChangePassword } = session.user;
    request.user = { id, email, displayName, role, canReviewQuestions, mustChangePassword };
    if (mustChangePassword && !(context.getClass().name === 'OwnerAuthController' && ['me', 'logout', 'changePassword'].includes(context.getHandler().name)))
      throw new ForbiddenException({ code: 'PASSWORD_CHANGE_REQUIRED', message: 'Bạn cần đổi mật khẩu trước khi tiếp tục' });
    return true;
  }
}
