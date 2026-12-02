import 'reflect-metadata';
import { config } from 'dotenv';
import { resolve } from 'node:path';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { validateProductionConfig, swaggerEnabled } from './shared/production-config';
import { cookieNames } from './shared/cookies';
import { AppModule } from './app.module';
import { ApiExceptionFilter } from './shared/api-exception.filter';
import { RequestIdMiddleware } from './shared/request-id.middleware';
import { apiCache } from './shared/api-cache.middleware';
import { vietnameseValidationPipe } from './shared/validation';
import { createHttpAdapter, siteBoundary } from './shared/site-boundary';

config({ path: [resolve(process.cwd(), '.env'), resolve(process.cwd(), '../../.env')], quiet: true });

export async function bootstrap() {
  validateProductionConfig();
  const app = await NestFactory.create(AppModule, createHttpAdapter(), { bufferLogs: true });
  const origin = process.env.APP_ORIGIN ?? 'http://localhost:5173';
  const showSwagger = swaggerEnabled();
  app.setGlobalPrefix('api/v1');
  // IP thật của thí sinh (giám sát đổi IP, giới hạn dải mạng) khi API đứng sau nginx. Chỉ tin proxy được khai báo.
  if (process.env.TRUST_PROXY) app.getHttpAdapter().getInstance().set('trust proxy', /^\d+$/.test(process.env.TRUST_PROXY) ? Number(process.env.TRUST_PROXY) : process.env.TRUST_PROXY);
  // Production chỉ Caddy đặt HSTS để tránh header lặp từ upstream.
  const hsts = process.env.NODE_ENV === 'production' ? false : undefined;
  const apiHeaders = helmet({ hsts, contentSecurityPolicy: { directives: { styleSrc: ["'self'"] } } });
  // Mẫu HTML của Swagger có thẻ style và thuộc tính style riêng.
  if (showSwagger) {
    app.use('/api/docs', helmet({ hsts }));
    app.use(/^(?!\/api\/docs(?:\/|$))/, apiHeaders);
  } else {
    app.use(apiHeaders);
  }
  app.use(cookieParser());
  app.use(apiCache);
  app.enableCors({ origin, credentials: true });
  app.use(new RequestIdMiddleware().use);
  app.use(siteBoundary());
  app.useGlobalPipes(vietnameseValidationPipe());
  app.useGlobalFilters(new ApiExceptionFilter());
  if (showSwagger) {
    const config = new DocumentBuilder()
      .setTitle('ExamAI API')
      .setDescription('REST API cho hệ thống khảo thí ExamAI')
      .setVersion('1.0')
      .addCookieAuth(cookieNames().session)
      .build();
    SwaggerModule.setup('api/docs', app, SwaggerModule.createDocument(app, config));
  }
  await app.listen(Number(process.env.PORT ?? 3000), '0.0.0.0');
  return app;
}

if (process.env.NODE_ENV !== 'test') void bootstrap();
