import { expect, it } from 'vitest';
import { performance } from './insights';
it('distinguishes unanswered and unassigned questions', () => {
  expect(performance(100, 80, 60)).toEqual({ rate: 0.6, answeredRate: 0.75, skipRate: 0.2, observed: 'MEDIUM', tentative: false });
  expect(performance(0, 0, 0)).toMatchObject({ observed: null, rate: null, answeredRate: null, skipRate: null });
  expect(performance(9, 9, 9).observed).toBeNull();
  expect(performance(10, 8, 8)).toMatchObject({ observed: 'EASY', tentative: true });
  expect(performance(30, 0, 0)).toMatchObject({ observed: 'HARD', answeredRate: null, tentative: false });
});
