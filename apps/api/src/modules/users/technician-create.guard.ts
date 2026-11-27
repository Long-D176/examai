import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';

/** Authorization runs before DTO validation so privileged roles return 403. */
@Injectable()
export class TechnicianCreateGuard implements CanActivate {
  canActivate(context: ExecutionContext) {
    const role: unknown = context.switchToHttp().getRequest().body?.role;
    if (role === 'TECHNICIAN' || role === 'OWNER')
      throw new ForbiddenException('Kỹ thuật viên chỉ được tạo giảng viên hoặc thí sinh');
    return true;
  }
}
