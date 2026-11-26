import { expect, it } from 'vitest';
import { similarityLabel } from './similarity-label';
it('labels the level and rounds the percentage in Vietnamese', () => {
  expect(similarityLabel({ level: 'NEAR_DUPLICATE', score: 0.923 })).toBe('Gần trùng ngân hàng 92%');
  expect(similarityLabel({ level: 'SIMILAR', score: 0.714 })).toBe('Tương tự 71%');
});
