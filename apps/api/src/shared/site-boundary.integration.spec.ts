import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { INestApplication } from '@nestjs/common';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import { ApiExceptionFilter } from './api-exception.filter';
import { RequestIdMiddleware } from './request-id.middleware';
import { createHttpAdapter, siteBoundary } from './site-boundary';

const nestRequire = createRequire(__filename);
nestRequire('ts-node/register/transpile-only');
const { AppModule } = nestRequire('../app.module.ts');
let app: INestApplication;

beforeAll(async () => {
  if (!new URL(process.env.DATABASE_URL ?? '').pathname.endsWith('_test')) throw new Error('Only _test databases');
  // Cùng adapter với bootstrap().
  app = await NestFactory.create(AppModule, createHttpAdapter(), { logger: false });
  app.setGlobalPrefix('api/v1'); app.use(cookieParser()); app.use(new RequestIdMiddleware().use); app.use(siteBoundary({ SITE_HEADER_REQUIRED: 'true' }));
  app.useGlobalFilters(new ApiExceptionFilter()); await app.init();
});
afterAll(async () => { await app?.close(); });

it('route owner viết hoa không tới được controller owner', async () => {
  // Không có header site: middleware đã chặn mọi biến thể; với header owner, chỉ còn router phân biệt hoa thường chặn.
  for (const path of ['/api/v1/OWNER/auth/me', '/api/v1/Owner/auth/me', '/api/v1/owner/AUTH/me']) {
    await request(app.getHttpServer()).get(path).set('x-examai-site', 'owner').expect(404);
    await request(app.getHttpServer()).get(path).set('x-examai-site', 'app').expect(404);
  }
  await request(app.getHttpServer()).get('/api/v1/owner/auth/me').set('x-examai-site', 'owner').expect(401);
  await request(app.getHttpServer()).get('/api/v1/owner/auth/me').set('x-examai-site', 'app').expect(404);
});

it('route app chạy với header app hoặc không header, bị chặn khi đến từ site Admin', async () => {
  await request(app.getHttpServer()).get('/api/v1/auth/me').set('x-examai-site', 'app').expect(401);
  await request(app.getHttpServer()).get('/api/v1/health/live').expect(200);
  await request(app.getHttpServer()).get('/api/v1/auth/me').set('x-examai-site', 'owner').expect(404);
  await request(app.getHttpServer()).get('/api/v1/AUTH/me').expect(404);
});

for (const [site, path] of [['app', '/api/v1/auth/login'], ['owner', '/api/v1/owner/auth/login']]) {
  it(`trả lỗi JSON tiếng Việt qua bộ đọc HTTP của site ${site}`, async () => {
    const post = (body: string) => request(app.getHttpServer()).post(path)
      .set('x-examai-site', site).type('json').send(body);
    const malformed = await post('{"email":"x"').expect(400);
    expect(malformed.body).toEqual({
      code: 'INVALID_JSON', message: 'Dữ liệu gửi lên không đúng định dạng JSON',
      requestId: malformed.headers['x-request-id'], path,
    });
    expect(malformed.headers['x-request-id']).toBeTruthy();
    const large = await post(JSON.stringify({ email: 'x'.repeat(102400) })).expect(413);
    expect(large.body).toMatchObject({
      code: 'HTTP_413', message: 'Dữ liệu gửi lên vượt quá giới hạn cho phép',
      requestId: large.headers['x-request-id'],
    });
    expect(large.headers['x-request-id']).toBeTruthy();
  });
}
