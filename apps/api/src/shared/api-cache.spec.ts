import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { apiCache } from './api-cache.middleware';

describe('Cache của API', () => {
  it.each(['/api/v1/auth/me', '/api/v1/owner/auth/me', '/api/v1/exams'])('không lưu phản hồi cá nhân %s', async (path) => {
    const app = express();
    app.use((_req, res, next) => { res.vary('Origin'); next(); });
    app.use(apiCache);
    app.get(path, (_req, res) => res.sendStatus(200));
    const response = await request(app).get(path).set('Cookie', 'examai_session=fixture');
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.headers.vary).toBe('Origin, Cookie');
  });
  it('giữ nguyên chính sách lưu bundle tĩnh', async () => {
    const app = express();
    app.use(apiCache);
    app.get('/assets/index.js', (_req, res) => res.setHeader('Cache-Control', 'public, max-age=31536000').sendStatus(200));
    expect((await request(app).get('/assets/index.js')).headers['cache-control']).toBe('public, max-age=31536000');
  });
});
