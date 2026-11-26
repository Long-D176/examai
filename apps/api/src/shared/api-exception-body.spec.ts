import { HttpStatus, NotFoundException } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiExceptionFilter } from './api-exception.filter';

function run(exception: unknown) {
  let status = 0;
  let body: { code?: unknown; message?: unknown } = {};
  const response = { locals: { requestId: 'req-1' }, status(code: number) { status = code; return this; }, json(value: typeof body) { body = value; return this; } };
  const host = { switchToHttp: () => ({ getResponse: () => response, getRequest: () => ({ method: 'POST', path: '/api/v1/questions' }) }) };
  new ApiExceptionFilter().catch(exception, host as never);
  return { status, body };
}

/** Lỗi body-parser như Express ném ra (`http-errors`): có `status`, `statusCode`, `type`. */
function bodyParserError(status: number, type: string) {
  return Object.assign(new Error('request entity too large'), { status, statusCode: status, type, expose: true });
}

describe('ApiExceptionFilter — lỗi đọc body và lỗi hệ thống', () => {
  afterEach(() => vi.restoreAllMocks());

  it('trả 413 cho body vượt giới hạn thay vì 500', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { status, body } = run(bodyParserError(413, 'entity.too.large'));
    expect(status).toBe(HttpStatus.PAYLOAD_TOO_LARGE);
    expect(body).toMatchObject({ code: 'HTTP_413', message: 'Dữ liệu gửi lên vượt quá giới hạn cho phép' });
    expect(error).not.toHaveBeenCalled();
  });

  it('giữ mã 4xx của các lỗi body khác', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(run(bodyParserError(400, 'entity.parse.failed')).status).toBe(400);
    expect(run(bodyParserError(415, 'charset.unsupported')).body).toMatchObject({ code: 'HTTP_415' });
  });

  it('ghi log lỗi 500 kèm requestId, không ghi chi tiết body', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { status, body } = run(new TypeError('Cannot read properties of undefined\n    at secret stack'));
    expect(status).toBe(500);
    expect(body).toMatchObject({ code: 'INTERNAL_ERROR', message: 'Lỗi hệ thống' });
    expect(error).toHaveBeenCalledTimes(1);
    const logged = JSON.parse(String(error.mock.calls[0][0]));
    expect(logged).toMatchObject({ event: 'request_failed', requestId: 'req-1', method: 'POST', path: '/api/v1/questions', error: 'TypeError', message: 'Cannot read properties of undefined' });
  });

  it('không ghi log lỗi nghiệp vụ 4xx', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(run(new NotFoundException('Không tìm thấy')).status).toBe(404);
    expect(error).not.toHaveBeenCalled();
  });

  it('không coi một đối tượng bất kỳ có status là lỗi body', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(run({ status: 404 }).status).toBe(500);
  });
});
