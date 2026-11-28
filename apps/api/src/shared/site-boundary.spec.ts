import { describe, expect, it, vi } from 'vitest';
import { siteBoundary } from './site-boundary';

function run(path: string, site: string | undefined, env: NodeJS.ProcessEnv = { SITE_HEADER_REQUIRED: 'true' }) {
  const next = vi.fn();
  const json = vi.fn();
  const response = { locals: {}, status: vi.fn((_code: number) => ({ json })) };
  siteBoundary(env)({ path, headers: site === undefined ? {} : { 'x-examai-site': site } } as never, response as never, next);
  return next.mock.calls.length ? 'next' : response.status.mock.calls[0]?.[0];
}

describe('Ranh giới site', () => {
  it('route owner chỉ nhận request đi qua site Admin, kể cả khi đổi hoa thường', () => {
    expect(run('/api/v1/owner/auth/me', 'owner')).toBe('next');
    for (const path of ['/api/v1/owner/auth/me', '/api/v1/OWNER/auth/me', '/api/v1/Owner/users', '/api/v1/owner'])
      for (const site of ['app', undefined, 'OWNER']) expect(run(path, site), `${path} ${site}`).toBe(404);
  });
  it('site Admin không gọi được route app; healthcheck nội bộ không cần header', () => {
    expect(run('/api/v1/auth/me', 'app')).toBe('next');
    expect(run('/api/v1/auth/me', 'owner')).toBe(404);
    expect(run('/api/v1/health/live', undefined)).toBe('next');
    expect(run('/api/v1/ownerless', 'app')).toBe('next');
  });
  it('tắt khi không yêu cầu (development, test gọi thẳng API)', () => {
    expect(run('/api/v1/OWNER/auth/me', undefined, {})).toBe('next');
  });
});
