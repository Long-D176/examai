import { describe, expect, it } from 'vitest';
import { validateProductionConfig, swaggerEnabled } from './production-config';
const safe = { NODE_ENV: 'production', COOKIE_SECURE: 'true', APP_ORIGIN: 'https://exam.example', DATABASE_URL: 'postgresql://user:private@db/app', TRUST_PROXY: '2', OWNER_TOTP_KEY: Buffer.alloc(32, 7).toString('base64') };
describe('Cấu hình production', () => {
  it('giữ development và chấp nhận cấu hình an toàn', () => {
    expect(() => validateProductionConfig({})).not.toThrow();
    expect(() => validateProductionConfig(safe)).not.toThrow();
  });
  it.each([{ COOKIE_SECURE: 'false' }, { APP_ORIGIN: 'http://exam.example' }, { APP_ORIGIN: '' }, { DATABASE_URL: 'postgresql://user:examai@db/app' }, { DATABASE_URL: 'postgresql://user:%65xamai@db/app' }, { TRUST_PROXY: '' }, { OWNER_TOTP_KEY: '' }, { OWNER_TOTP_KEY: 'c2hvcnQ=' }])('từ chối cấu hình %j', (bad) => {
    expect(() => validateProductionConfig({ ...safe, ...bad })).toThrow();
  });
  it('AI ngoài cần HTTPS và khóa', () => {
    const gemini = { ...safe, AI_PROVIDER: 'openai_compatible', AI_ALLOW_REMOTE: 'true', AI_BASE_URL: 'https://generativelanguage.googleapis.com/v1beta/openai', AI_API_KEY: 'k' };
    expect(() => validateProductionConfig(gemini)).not.toThrow();
    expect(() => validateProductionConfig({ ...gemini, AI_BASE_URL: 'http://generativelanguage.googleapis.com/v1beta/openai' })).toThrow();
    expect(() => validateProductionConfig({ ...gemini, AI_API_KEY: '' })).toThrow();
    expect(() => validateProductionConfig({ ...gemini, AI_PROVIDER: 'disabled', AI_API_KEY: '' })).not.toThrow();
  });
  it('chỉ bật Swagger production khi được yêu cầu', () => {
    expect(swaggerEnabled({})).toBe(true);
    expect(swaggerEnabled(safe)).toBe(false);
    expect(swaggerEnabled({ ...safe, SWAGGER_ENABLED: 'true' })).toBe(true);
  });
});
