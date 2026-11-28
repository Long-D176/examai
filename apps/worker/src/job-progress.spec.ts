import { describe, expect, it } from 'vitest';
import { jobBudget, JobProgress } from './job-progress';

describe('hạn job và tiến độ', () => {
  it('giữ slot đã có và không đếm hai lần khi thử lại', () => {
    const p = new JobProgress(3, [0], 100);
    expect(p.canStart(99)).toBe(true);
    p.record(1, false);
    expect(p.snapshot()).toEqual({ done: 2, failed: 1, total: 3 });
    p.record(1, true);
    expect(p.snapshot()).toEqual({ done: 2, failed: 0, total: 3 });
  });
  it('chặn đúng hạn và cấu hình không hợp lệ về mặc định', () => {
    const p = new JobProgress(1, [], 100);
    expect(p.canStart(100)).toBe(false);
    expect(p.budgetExceeded).toBe(true);
    for (const value of [undefined, 'NaN', '-1', '0']) expect(jobBudget(value)).toBe(600000);
    expect(jobBudget('25')).toBe(25);
  });
});
