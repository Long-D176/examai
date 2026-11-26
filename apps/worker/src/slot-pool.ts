/** Stop and drain all in-flight work before reporting a failure or releasing a lease. */
export async function runSlots(slots: number[], concurrency: number, parent: AbortSignal, task: (slot: number, signal: AbortSignal) => Promise<void>) {
  const stop = new AbortController();
  const signal = AbortSignal.any([parent, stop.signal]);
  let next = 0;
  let firstError: unknown;
  const results = await Promise.allSettled(Array.from({ length: Math.min(concurrency, slots.length) }, async () => {
    while (next < slots.length && !signal.aborted) {
      const slot = slots[next++];
      try { await task(slot, signal); } catch (error) { if (!stop.signal.aborted) firstError = error; stop.abort(); throw error; }
    }
  }));
  const failure = results.find((r): r is PromiseRejectedResult => r.status === 'rejected');
  if (failure) throw firstError ?? failure.reason;
}
export function slotConcurrency(value?: string) {
  const n = Number(value ?? 1);
  return Number.isFinite(n) ? Math.max(1, Math.min(4, Math.floor(n))) : 1;
}
