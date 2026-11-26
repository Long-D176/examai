import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus } from '@nestjs/common';
import type { Request, Response } from 'express';
import type { ApiError } from '@examai/contracts';
import { Prisma } from '@prisma/client';
import { isTransactionConflict } from './transaction-conflict';

/**
 * ID trong URL không phải UUID: Prisma báo P2023 với truy vấn thường, còn `$queryRaw ... ::uuid` báo P2010 kèm SQLSTATE 22P02.
 * Đây là lỗi đầu vào của client (400), không phải lỗi hệ thống.
 */
function isMalformedIdentifier(exception: unknown) {
  if (!(exception instanceof Prisma.PrismaClientKnownRequestError)) return false;
  if (exception.code === 'P2023') return true;
  return exception.code === 'P2010' && (exception.meta as { code?: unknown } | undefined)?.code === '22P02';
}

/**
 * Lỗi đọc body của Express (body-parser: quá lớn, JSON hỏng, sai charset) không phải HttpException nhưng mang sẵn
 * mã 4xx trong `status`/`statusCode` và `type`. Trả đúng mã đó thay vì 500.
 */
function requestBodyErrorStatus(exception: unknown) {
  if (!exception || typeof exception !== 'object' || exception instanceof HttpException) return undefined;
  const { status, statusCode, type } = exception as { status?: unknown; statusCode?: unknown; type?: unknown };
  const code = typeof status === 'number' ? status : typeof statusCode === 'number' ? statusCode : undefined;
  return typeof type === 'string' && code !== undefined && code >= 400 && code < 500 ? code : undefined;
}

const BODY_ERROR_MESSAGES: Record<number, string> = {
  [HttpStatus.PAYLOAD_TOO_LARGE]: 'Dữ liệu gửi lên vượt quá giới hạn cho phép',
  [HttpStatus.UNSUPPORTED_MEDIA_TYPE]: 'Định dạng dữ liệu gửi lên không được hỗ trợ',
};

/** Ghi lỗi hệ thống để truy vết theo requestId; chỉ tên, mã và dòng đầu thông điệp — không ghi body, cookie hay tham số truy vấn. */
function logInternalError(exception: unknown, requestId: unknown, method: string, path: string) {
  const error = exception instanceof Error ? exception : undefined;
  console.error(JSON.stringify({
    event: 'request_failed',
    requestId,
    method,
    path,
    error: error?.name ?? typeof exception,
    code: (exception as { code?: unknown } | null)?.code,
    message: (error?.message ?? String(exception)).split('\n')[0].slice(0, 200),
  }));
}

@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request>();
    const databaseConflict = (exception instanceof Prisma.PrismaClientKnownRequestError && ['P2002', 'P2003'].includes(exception.code)) || isTransactionConflict(exception);
    const malformedId = isMalformedIdentifier(exception);
    const bodyErrorStatus = requestBodyErrorStatus(exception);
    const status = exception instanceof HttpException ? exception.getStatus() : databaseConflict ? HttpStatus.CONFLICT : malformedId ? HttpStatus.BAD_REQUEST : bodyErrorStatus ?? HttpStatus.INTERNAL_SERVER_ERROR;
    if (status >= 500) logInternalError(exception, response.locals.requestId, request.method, request.path);
    const payload = exception instanceof HttpException ? exception.getResponse() : undefined;
    // 413 từ body-parser hoặc multer ("File too large") luôn trả thông điệp tiếng Việt thống nhất.
    const message = status === HttpStatus.TOO_MANY_REQUESTS ? 'Bạn thao tác quá nhanh, vui lòng thử lại sau ít phút' :
      status === HttpStatus.PAYLOAD_TOO_LARGE ? BODY_ERROR_MESSAGES[HttpStatus.PAYLOAD_TOO_LARGE] :
      typeof payload === 'string'
        ? payload
        : typeof payload === 'object' && payload && 'message' in payload
          ? (payload as { message: string | string[] }).message
          : databaseConflict ? 'Dữ liệu trùng, đang được tham chiếu hoặc đã thay đổi; vui lòng kiểm tra và tải lại' : malformedId ? 'Mã định danh không hợp lệ'
            : bodyErrorStatus ? BODY_ERROR_MESSAGES[bodyErrorStatus] ?? 'Dữ liệu gửi lên không hợp lệ' : 'Lỗi hệ thống';
    // Cho phép handler đặt mã lỗi nghiệp vụ ổn định (vd AI_DOCUMENT_REQUIRED); mặc định giữ HTTP_<status>.
    const customCode = typeof payload === 'object' && payload && 'code' in payload && typeof (payload as { code: unknown }).code === 'string' ? (payload as { code: string }).code : undefined;
    // `details` chỉ đi kèm mã nghiệp vụ do handler chủ động đặt, không lộ chi tiết lỗi hệ thống.
    const details = customCode && status !== 500 && typeof payload === 'object' && payload && 'details' in payload ? (payload as { details: unknown }).details : undefined;
    const body: ApiError = {
      code: status === 500 ? 'INTERNAL_ERROR' : customCode ?? `HTTP_${status}`,
      message,
      ...(details !== undefined ? { details } : {}),
      requestId: response.locals.requestId,
      path: request.path,
    };
    response.status(status).json(body);
  }
}
