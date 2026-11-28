import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { INestApplication } from '@nestjs/common';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { afterAll, beforeAll, it } from 'vitest';
import { createRequire } from 'node:module';
import { ApiExceptionFilter } from './api-exception.filter';
import { createHttpAdapter, siteBoundary } from './site-boundary';

const nestRequire = createRequire(__filename);
nestRequire('ts-node/register/transpile-only');
const { AppModule } = nestRequire('../app.module.ts');
let app: INestApplication;

beforeAll(async () => {
  if (!new URL(process.env.DATABASE_URL ?? '').pathname.endsWith('_test')) throw new Error('Only _test databases');
  // Cùng adapter với bootstrap().
  app = await NestFactory.create(AppModule, createHttpAdapter(), { logger: false });
  app.setGlobalPrefix('api/v1'); app.use(cookieParser()); app.use(siteBoundary({ SITE_HEADER_REQUIRED: 'true' }));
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
