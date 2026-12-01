import { cookieNames, cookieOptions } from '../../shared/cookies';
import { Body, Controller, Get, Header, Post, Req, Res, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { CurrentUser } from '../../shared/auth.decorators';
import { AuthGuard } from '../../shared/auth.guard';
import type { AuthUser } from '../../shared/auth.types';
import { CsrfGuard } from '../../shared/csrf.guard';
import { AuthService } from './auth.service';
import { ChangePasswordDto, LoginDto } from './dto';
import { issueDeviceCookie } from '../attempts/attempt-device';

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  // 10 lần/phút cho mỗi IP + email (chống dò mật khẩu một tài khoản) và 600 lần/phút cho mỗi IP (cả khối thi
  // đăng nhập cùng lúc qua một NAT vẫn qua được, nhưng dò tràn lan nhiều tài khoản bị chặn).
  @Throttle({ default: { limit: Number(process.env.THROTTLE_LOGIN_LIMIT ?? 10), ttl: 60_000 }, network: { limit: 600, ttl: 60_000 } })
  @Post('login')
  async login(@Body() dto: LoginDto, @Req() request: Request, @Res({ passthrough: true }) response: Response) {
    const result = await this.auth.login(dto.email, dto.password);
    const secure = process.env.COOKIE_SECURE === 'true';
    response.cookie(cookieNames().session, result.token, {
      httpOnly: true, sameSite: 'lax', secure, expires: result.expiresAt, path: '/',
    });
    response.cookie(cookieNames().csrf, result.csrf, {
      httpOnly: false, sameSite: 'lax', secure, expires: result.expiresAt, path: '/',
    });
    if (result.user.role === 'STUDENT') issueDeviceCookie(request, response);
    return { user: result.user, csrfToken: result.csrf };
  }

  @Post('logout')
  @UseGuards(AuthGuard, CsrfGuard)
  async logout(@Req() request: Request, @Res({ passthrough: true }) response: Response) {
    await this.auth.logout(request.cookies?.[cookieNames().session]);
    response.clearCookie(cookieNames().session, cookieOptions());
    response.clearCookie(cookieNames().csrf, cookieOptions());
    return { success: true };
  }

  @Get('me')
  @Header('Cache-Control', 'no-store')
  @UseGuards(AuthGuard)
  me(@CurrentUser() user: AuthUser, @Req() request: Request, @Res({ passthrough: true }) response: Response) {
    if (user.role === 'STUDENT') issueDeviceCookie(request, response);
    return { user };
  }

  @Post('change-password')
  @Throttle({ default: { limit: 5, ttl: 60000 } })
  @UseGuards(AuthGuard, CsrfGuard)
  async changePassword(@CurrentUser() user: AuthUser, @Body() dto: ChangePasswordDto,
    @Res({ passthrough: true }) response: Response) {
    await this.auth.changePassword(user, dto);
    response.clearCookie(cookieNames().session, cookieOptions());
    response.clearCookie(cookieNames().csrf, cookieOptions());
    return { success: true };
  }
}
