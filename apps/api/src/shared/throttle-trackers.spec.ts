import { describe, expect, it } from 'vitest';
import { ipTracker, sessionOrIpTracker } from './throttle-trackers';

describe('throttle trackers', () => {
  it('counts signed-in requests per session, so a shared classroom IP is not one bucket', () => {
    const a = sessionOrIpTracker({ ip: '10.0.0.1', cookies: { examai_session: 'token-a' }, originalUrl: '/api/v1/attempts/x/answers/y' });
    const b = sessionOrIpTracker({ ip: '10.0.0.1', cookies: { examai_session: 'token-b' }, originalUrl: '/api/v1/attempts/x/answers/y' });
    expect(a).toMatch(/^session:/);
    expect(a).not.toBe(b);
    expect(a).not.toContain('token-a');
  });

  it('keeps login and anonymous requests on the IP bucket even with a forged cookie', () => {
    expect(sessionOrIpTracker({ ip: '10.0.0.1', cookies: { examai_session: 'forged' }, originalUrl: '/api/v1/auth/login', body: { email: ' An@Test.local ' } })).toBe('ip:10.0.0.1:login:an@test.local');
    expect(sessionOrIpTracker({ ip: '10.0.0.1', originalUrl: '/api/v1/auth/login', body: { email: 'binh@test.local' } })).not.toBe(sessionOrIpTracker({ ip: '10.0.0.1', originalUrl: '/api/v1/auth/login', body: { email: 'an@test.local' } }));
    expect(sessionOrIpTracker({ ip: '10.0.0.1', cookies: {}, originalUrl: '/api/v1/health/live' })).toBe('ip:10.0.0.1');
    expect(ipTracker({ ip: '10.0.0.2', cookies: { examai_session: 'x' } })).toBe('ip:10.0.0.2');
  });
});
