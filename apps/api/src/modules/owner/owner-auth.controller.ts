import { Body, Controller, Get, Post, Req, Res, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { setTimeout as delay } from 'node:timers/promises';
import { CurrentUser } from '../../shared/auth.decorators';
import type { AuthUser } from '../../shared/auth.types';
import { cookieNames, cookieOptions } from '../../shared/cookies';
import { OwnerCsrfGuard } from '../../shared/csrf.guard';
import { OwnerGuard } from '../../shared/owner.guard';
import { ipTracker } from '../../shared/throttle-trackers';
import { AuthService } from '../auth/auth.service';
import { ChangePasswordDto, LoginDto } from '../auth/dto';
import { OwnerChallengeDto } from './dto';
import { OwnerAuthService } from './owner-auth.service';

@ApiTags('owner-auth')
@Controller('owner/auth')
export class OwnerAuthController {
  private readonly failures = new Map<string, { count: number; until: number }>();
  constructor(private readonly owner: OwnerAuthService, private readonly auth: AuthService) {}

  @Post('login')
  @Throttle({ default: { limit: 5, ttl: 60_000, getTracker: ipTracker } })
  async login(@Body() dto: LoginDto, @Req() req: Request) {
    const ip = req.ip ?? 'unknown';
    const now = Date.now();
    for (const [key, value] of this.failures) if (value.until <= now) this.failures.delete(key);
    const failures = this.failures.get(ip)?.count ?? 0;
    await delay(Math.min(2000, failures * 250));
    try { const result = await this.owner.login(dto.email, dto.password); this.failures.delete(ip); return result; }
    catch (error) { this.failures.set(ip, { count: failures + 1, until: now + 60_000 }); throw error; }
  }

  @Post('verify')
  @Throttle({ default: { limit: 20, ttl: 60_000, getTracker: ipTracker } })
  async verify(@Body() dto: OwnerChallengeDto, @Res({ passthrough: true }) response: Response) {
    const result = await this.owner.verifyChallenge(dto.challenge, dto.code);
    response.cookie(cookieNames('OWNER').session, result.token, { ...cookieOptions('OWNER'), httpOnly: true, expires: result.expiresAt });
    response.cookie(cookieNames('OWNER').csrf, result.csrf, { ...cookieOptions('OWNER'), httpOnly: false, expires: result.expiresAt });
    return { user: result.user, csrfToken: result.csrf };
  }
  @Get('me') @UseGuards(OwnerGuard)
  me(@CurrentUser() user: AuthUser) { return { user }; }

  @Post('logout') @UseGuards(OwnerGuard, OwnerCsrfGuard)
  async logout(@Req() req: Request, @Res({ passthrough: true }) response: Response) {
    await this.auth.logout(req.cookies?.[cookieNames('OWNER').session]);
    this.clear(response); return { success: true };
  }
  @Post('change-password') @UseGuards(OwnerGuard, OwnerCsrfGuard)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  async changePassword(@CurrentUser() user: AuthUser, @Body() dto: ChangePasswordDto, @Res({ passthrough: true }) response: Response) {
    await this.auth.changePassword(user, dto); this.clear(response); return { success: true };
  }
  private clear(response: Response) {
    response.clearCookie(cookieNames('OWNER').session, cookieOptions('OWNER'));
    response.clearCookie(cookieNames('OWNER').csrf, cookieOptions('OWNER'));
  }
}
