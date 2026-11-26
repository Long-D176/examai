import { describe, expect, it } from 'vitest';
import { shuffleKeepingFixed } from './option-order';

const reverse = <T>(items: T[]) => items.reverse();
const opts = (fixed: number[]) => [3, 1, 0, 2].map((position) => ({ position, fixedPosition: fixed.includes(position), id: String.fromCharCode(65 + position) }));

describe('shuffleKeepingFixed', () => {
  it('giữ phương án cố định ở đúng vị trí gốc, xáo phần còn lại', () => {
    expect(shuffleKeepingFixed(opts([3]), reverse).map((o) => o.id)).toEqual(['C', 'B', 'A', 'D']);
  });
  it('nhiều phương án cố định', () => {
    expect(shuffleKeepingFixed(opts([0, 3]), reverse).map((o) => o.id)).toEqual(['A', 'C', 'B', 'D']);
  });
  it('không có phương án cố định thì xáo toàn bộ theo thứ tự vị trí', () => {
    expect(shuffleKeepingFixed(opts([]), reverse).map((o) => o.id)).toEqual(['D', 'C', 'B', 'A']);
  });
  it('tất cả cố định thì giữ nguyên thứ tự gốc', () => {
    expect(shuffleKeepingFixed(opts([0, 1, 2, 3]), reverse).map((o) => o.id)).toEqual(['A', 'B', 'C', 'D']);
  });
});
