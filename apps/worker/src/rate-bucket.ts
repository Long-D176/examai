/** Bucket một token, nạp đều để tránh dồn request; dùng chung mọi model cùng endpoint. */
export class RateBucket {
  private next = 0;
  private pausedUntil = 0;
  constructor(private readonly rpm: number) {}
  pause(ms: number) { this.pausedUntil = Math.max(this.pausedUntil, Date.now() + ms); }
  async acquire(signal?: AbortSignal) {
    for (;;) {
      if (signal?.aborted) throw new Error('WORKER_SHUTDOWN');
      const wait = Math.max(this.next, this.pausedUntil) - Date.now();
      if (wait <= 0) {
        this.next = Date.now() + (this.rpm > 0 ? 60_000 / this.rpm : 0);
        return;
      }
      await new Promise<void>((resolve, reject) => {
        const abort = () => { clearTimeout(timer); reject(new Error('WORKER_SHUTDOWN')); };
        const timer = setTimeout(() => { signal?.removeEventListener('abort', abort); resolve(); }, Math.min(wait, 2_147_483_647));
        signal?.addEventListener('abort', abort, { once: true });
      });
    }
  }
}

const buckets = new Map<string, RateBucket>();
export function sharedBucket(baseUrl: string, rpm: number) {
  const key = baseUrl.replace(/\/+$/, '');
  let bucket = buckets.get(key);
  if (!bucket) { bucket = new RateBucket(rpm); buckets.set(key, bucket); }
  return bucket;
}
