import { ConflictException, HttpException } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import type { Request, Response } from 'express';
import { deviceFamily, requestMeta } from '../proctoring/net';

const DEVICE_COOKIE = 'examai_device';

export function hashDevice(token: unknown) {
  return typeof token === 'string' && /^[a-f0-9]{64}$/.test(token)
    ? createHash('sha256').update(token).digest('hex') : null;
}

export function issueDeviceCookie(request: Request, response: Response) {
  if (hashDevice(request.cookies?.[DEVICE_COOKIE])) return;
  response.cookie(DEVICE_COOKIE, randomBytes(32).toString('hex'), {
    httpOnly: true, secure: request.secure || process.env.COOKIE_SECURE === 'true',
    sameSite: 'lax', path: '/api', maxAge: 365 * 24 * 60 * 60 * 1000,
  });
}

export function attemptDeviceHash(request: Request) {
  return hashDevice(request.cookies?.[DEVICE_COOKIE]);
}

export function attemptRequest(request: Request) {
  return { ...requestMeta(request), deviceHash: attemptDeviceHash(request), tabId: request.get('x-exam-client')?.slice(0, 64) || undefined };
}

export function requireDeviceCookie() {
  return new HttpException({ code: 'ATTEMPT_DEVICE_COOKIE_REQUIRED', message: 'Hãy bật cookie và tải lại trang trước khi vào thi.' }, 428);
}

export function otherDevice(attempt: { id: string; startedAt: Date; startUserAgent: string | null }) {
  return new ConflictException({
    code: 'ATTEMPT_ON_OTHER_DEVICE', message: 'Bài thi đang được làm trên thiết bị khác',
    details: { attempt_id: attempt.id, started_at: attempt.startedAt, device_family: deviceFamily(attempt.startUserAgent) },
  });
}

export function assertAttemptTab(owner: string | null, client: string | undefined) {
  if (owner && owner !== client) throw new ConflictException({ code: 'ATTEMPT_ON_OTHER_TAB', message: 'Bài thi đang mở ở tab khác' });
}
