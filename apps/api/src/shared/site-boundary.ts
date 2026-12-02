import { BadRequestException } from '@nestjs/common';
import { ExpressAdapter } from '@nestjs/platform-express';
import express, { type NextFunction, type Request, type Response } from 'express';

/** Header do nginx của từng site đặt (ghi đè giá trị client gửi): `app` cho domain chính, `owner` cho site Admin. */
export const SITE_HEADER = 'x-examai-site';

const OWNER_PATH = /^\/api\/v1\/owner(?:\/|$)/i;

class SiteHttpAdapter extends ExpressAdapter {
  override setErrorHandler(handler: (error: unknown, req: Request, res: Response, next: NextFunction) => void, prefix?: string) {
    return super.setErrorHandler((error: unknown, req: Request, res: Response, next: NextFunction) => {
      // Chuẩn hóa trước khi Nest chuyển SyntaxError thành BadRequestException và bỏ trường type.
      if (req.is('application/json') && error instanceof SyntaxError && (error as { type?: unknown }).type === 'entity.parse.failed') {
        return handler(new BadRequestException({
          code: 'INVALID_JSON',
          message: 'Dữ liệu gửi lên không đúng định dạng JSON',
        }), req, res, next);
      }
      return handler(error, req, res, next);
    }, prefix);
  }
}

/**
 * Ranh giới site ở chính API, không chỉ dựa vào `location` của nginx: route owner chỉ nhận request đi qua site Admin,
 * và request mang header của site Admin không gọi được route app. Chỉ bật khi `SITE_HEADER_REQUIRED=true` (production sau nginx), vì test và
 * development gọi thẳng API không qua nginx.
 */
export function siteBoundary(env: NodeJS.ProcessEnv = process.env) {
  const required = env.SITE_HEADER_REQUIRED === 'true';
  return (request: Request, response: Response, next: NextFunction) => {
    if (!required) return next();
    const site = request.headers[SITE_HEADER];
    const ownerRoute = OWNER_PATH.test(request.path);
    // Route app không bắt buộc header: healthcheck của Docker gọi thẳng 127.0.0.1:3000 không qua nginx.
    if (ownerRoute ? site === 'owner' : site !== 'owner') return next();
    response.status(404).json({ code: 'HTTP_404', message: 'Không tìm thấy', requestId: response.locals.requestId, path: request.path });
  };
}

/**
 * Adapter Express dùng chung cho bootstrap và test: route phân biệt hoa thường (`/OWNER/` không trùng `/owner/`).
 * Phải đặt trước khi tạo ExpressAdapter: constructor của adapter đã dựng router Express, và router chốt chế độ này lúc tạo.
 */
export function createHttpAdapter() {
  const server = express();
  server.set('case sensitive routing', true);
  return new SiteHttpAdapter(server);
}
