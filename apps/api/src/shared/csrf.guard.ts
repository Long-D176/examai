import { cookieNames } from './cookies';
import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import type { Request } from 'express';

@Injectable()
export class CsrfGuard implements CanActivate {
  protected audience: 'APP' | 'OWNER' = 'APP';
  canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<Request>();
    if (['GET', 'HEAD', 'OPTIONS'].includes(request.method)) return true;
    const cookie = request.cookies?.[cookieNames(this.audience).csrf] as string | undefined;
    const header = request.headers['x-csrf-token'];
    if (!cookie || typeof header !== 'string' || cookie !== header) {
      throw new ForbiddenException('CSRF token không hợp lệ');
    }
    return true;
  }
}

@Injectable()
export class OwnerCsrfGuard extends CsrfGuard {
  protected override audience = 'OWNER' as const;
}
