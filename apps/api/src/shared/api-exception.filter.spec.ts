import { ConflictException, HttpStatus } from '@nestjs/common';
import { ThrottlerException } from '@nestjs/throttler';
import { Prisma } from '@prisma/client';
import { describe, expect, it } from 'vitest';
import { ApiExceptionFilter } from './api-exception.filter';

describe('ApiExceptionFilter', () => {
  it('returns a Vietnamese message for rate limiting instead of the library text', () => {
    let status = 0; let body: { message?: unknown } = {};
    const response = { locals: {}, status(code: number) { status = code; return this; }, json(value: typeof body) { body = value; return this; } };
    new ApiExceptionFilter().catch(new ThrottlerException(), { switchToHttp: () => ({ getResponse: () => response, getRequest: () => ({ path: '/api/v1/auth/login' }) }) } as never);
    expect(status).toBe(HttpStatus.TOO_MANY_REQUESTS);
    expect(body.message).toBe('Bạn thao tác quá nhanh, vui lòng thử lại sau ít phút');
  });

  it.each([
    ['P2023', undefined],
    ['P2010', { code: '22P02' }],
  ])('maps a malformed identifier (%s) to 400 instead of 500', (code, meta) => {
    let status = 0; let body: { message?: unknown; code?: unknown } = {};
    const response = { locals: {}, status(value: number) { status = value; return this; }, json(value: typeof body) { body = value; return this; } };
    const error = new Prisma.PrismaClientKnownRequestError('invalid uuid', { code, clientVersion: 'test', meta });
    new ApiExceptionFilter().catch(error, { switchToHttp: () => ({ getResponse: () => response, getRequest: () => ({ path: '/api/v1/attempts/abc' }) }) } as never);
    expect(status).toBe(HttpStatus.BAD_REQUEST);
    expect(body).toMatchObject({ code: 'HTTP_400', message: 'Mã định danh không hợp lệ' });
  });

  it('passes details through only together with a business error code', () => {
    let body: { code?: unknown; details?: unknown } = {};
    const response = { locals: {}, status() { return this; }, json(value: typeof body) { body = value; return this; } };
    const host = { switchToHttp: () => ({ getResponse: () => response, getRequest: () => ({ path: '/api/v1/classes/a/members' }) }) } as never;
    new ApiExceptionFilter().catch(new ConflictException({ code: 'SUBJECT_ENROLLMENT_CONFLICT', message: 'x', details: { conflicts: [1] } }), host);
    expect(body).toMatchObject({ code: 'SUBJECT_ENROLLMENT_CONFLICT', details: { conflicts: [1] } });
    new ApiExceptionFilter().catch(new ConflictException({ message: 'x', details: 'internal' }), host);
    expect(body.details).toBeUndefined();
  });
});
