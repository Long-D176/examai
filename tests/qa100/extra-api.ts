import { expect, request as playwrightRequest, type APIRequestContext } from '@playwright/test';
import { execSync, spawn } from 'node:child_process';
import { database } from './safety';
import { prefix } from './helpers';

/** A second API process on the QA test database with selected env overrides (default throttle, real AI provider…). */
export async function startExtraApi(port: number, env: Record<string, string>): Promise<{ api: APIRequestContext; stop: () => Promise<void> }> {
  const child = spawn(process.execPath, ['tests/qa100/server.mjs', 'api'], {
    env: { ...process.env, DATABASE_URL: database, QA100_API_PORT: String(port), ...env }, stdio: 'ignore', windowsHide: true,
  });
  const api = await playwrightRequest.newContext({ baseURL: `http://127.0.0.1:${port}` });
  await expect.poll(async () => (await api.get(`${prefix}/health/live`).catch(() => null))?.status() ?? 0, { timeout: 90_000, intervals: [1000] }).toBe(200);
  return {
    api,
    stop: async () => {
      await api.dispose();
      if (child.pid) try { execSync(`taskkill /PID ${child.pid} /T /F`, { stdio: 'ignore' }); } catch { child.kill(); }
    },
  };
}
