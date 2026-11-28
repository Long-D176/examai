import { afterEach, expect, it, vi } from 'vitest';
import { RateBucket, sharedBucket } from './rate-bucket';
import { readProviderConfig } from './provider';

afterEach(() => vi.useRealTimers());
it('chia sẻ endpoint và nạp token đúng RPM giữa các slot', async () => {
  vi.useFakeTimers();
  const b = sharedBucket('http://bucket.test/v1/', 60);
  expect(sharedBucket('http://bucket.test/v1', 60)).toBe(b);
  await b.acquire();
  let done = 0;
  const pending = Promise.all([b.acquire().then(() => done++), b.acquire().then(() => done++)]);
  await vi.advanceTimersByTimeAsync(999);
  expect(done).toBe(0);
  await vi.advanceTimersByTimeAsync(1001);
  await pending;
  expect(done).toBe(2);
});
it('Retry-After dừng cả bucket, chờ hủy được và không chiếm token', async () => {
  vi.useFakeTimers();
  const b = new RateBucket(0);
  b.pause(5000);
  const stop = new AbortController();
  const cancelled = expect(b.acquire(stop.signal)).rejects.toThrow('WORKER_SHUTDOWN');
  stop.abort();
  await cancelled;
  let done = false;
  const pending = b.acquire().then(() => { done = true; });
  await vi.advanceTimersByTimeAsync(4999);
  expect(done).toBe(false);
  await vi.advanceTimersByTimeAsync(1);
  await pending;
  expect(done).toBe(true);
});
it('RPM mặc định theo local/remote, cấu hình lỗi về mặc định', () => {
  expect(readProviderConfig({ AI_BASE_URL: 'http://127.0.0.1' }).rpmLimit).toBe(0);
  expect(readProviderConfig({ AI_BASE_URL: 'https://example.test', AI_RPM_LIMIT: 'bad' }).rpmLimit).toBe(15);
  expect(readProviderConfig({ AI_RPM_LIMIT: '0' }).rpmLimit).toBe(0);
  expect(readProviderConfig({ AI_BASE_URL: 'https://example.test', AI_RPM_LIMIT: '', AI_TIMEOUT_RETRIES: '', AI_REQUEST_TIMEOUT_MS: '' })).toMatchObject({ rpmLimit: 15, timeoutRetries: 2, timeoutMs: 25000 });
});
