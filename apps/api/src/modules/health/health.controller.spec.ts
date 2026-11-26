import { describe, expect, it, vi } from 'vitest';
import { HealthController } from './health.controller';

describe('HealthController', () => {
  it('returns a safe liveness payload', () => {
    const controller = new HealthController({ $queryRaw: vi.fn() } as never);
    expect(controller.live()).toMatchObject({ status: 'ok', service: 'examai-api' });
  });
});
