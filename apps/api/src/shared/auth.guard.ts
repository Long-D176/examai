import { cookieNames } from './cookies';
import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import type { Request } from 'express';
import { PrismaService } from '../prisma/prisma.service';
import type { AuthUser } from './auth.types';
import { idleCutoff, touchSession } from './session-idle';

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private readonly prisma: PrismaService) {}

  async canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<Request>() as Request & { user: AuthUser };
    const token = request.cookies?.[cookieNames().session] as string | undefined;
    if (!token) throw new UnauthorizedException('Vui lòng đăng nhập');
    const tokenHash = createHash('sha256').update(token).digest('hex');
    const session = await this.prisma.session.findFirst({
      where: { tokenHash, revokedAt: null, expiresAt: { gt: new Date() }, lastSeenAt: { gt: idleCutoff('APP') } },
      include: { user: true },
    });
    if (!session || session.audience !== 'APP' || session.user.role === 'OWNER' || session.user.status !== 'ACTIVE')
      throw new UnauthorizedException('Phiên không hợp lệ');
    await touchSession(this.prisma, session);
    request.user = {
      id: session.user.id,
      email: session.user.email,
      displayName: session.user.displayName,
      role: session.user.role,
      canReviewQuestions: session.user.canReviewQuestions,
      mustChangePassword: session.user.mustChangePassword,
    };
    // So khớp controller/handler, không tin URL hoặc query do client cung cấp.
    const passwordRoute = context.getClass().name === 'AuthController'
      && ['me', 'logout', 'changePassword'].includes(context.getHandler().name);
    if (session.user.mustChangePassword && !passwordRoute)
      throw new ForbiddenException({ code: 'PASSWORD_CHANGE_REQUIRED', message: 'Bạn cần đổi mật khẩu trước khi tiếp tục' });
    return true;
  }
}
