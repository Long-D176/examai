import { expect, it } from 'vitest';
import { runSlots, slotConcurrency } from './slot-pool';
it('runs only missing slots once with a bounded number of active tasks', async () => {
  const done = new Set([0, 2]); const visits: number[] = []; let active = 0; let peak = 0;
  await runSlots([1, 3, 4, 5], 3, new AbortController().signal, async slot => {
    active++; peak = Math.max(peak, active);
    await new Promise(resolve => setTimeout(resolve, 5));
    visits.push(slot); done.add(slot); active--;
  });
  expect(new Set(visits).size).toBe(4); expect(done.size).toBe(6); expect(peak).toBe(3);
});
it('aborts and drains siblings before returning a failure', async () => {
  let drained = false;
  await expect(runSlots([0, 1, 2], 2, new AbortController().signal, async (slot, signal) => {
    if (slot === 0) { await new Promise(resolve => setTimeout(resolve, 5)); throw new Error('lost'); }
    await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true })); drained = true;
  })).rejects.toThrow('lost');
  expect(drained).toBe(true);
});
it('bounds concurrency and accepts an already cancelled parent', async () => {
  expect(['0', '8', 'bad', '2'].map(slotConcurrency)).toEqual([1, 4, 1, 2]);
  const controller = new AbortController(); controller.abort();
  let called = false; await runSlots([0], 1, controller.signal, async () => { called = true; });
  expect(called).toBe(false);
});
