import { describe, expect, it } from 'vitest';
import { planAutoFill, selectRandomQuestions } from './question-selection';

describe('selectRandomQuestions', () => {
  it('is deterministic for the same seed and returns the requested count', () => {
    const items = Array.from({ length: 20 }, (_, i) => ({ id: `q${i}` }));
    expect(selectRandomQuestions(items, 5, 'seed')).toEqual(selectRandomQuestions(items, 5, 'seed'));
    expect(selectRandomQuestions(items, 5, 'seed')).toHaveLength(5);
  });
});

describe('planAutoFill', () => {
  const pool = {
    EASY: Array.from({ length: 6 }, (_, i) => ({ id: `e${i}` })),
    MEDIUM: Array.from({ length: 3 }, (_, i) => ({ id: `m${i}` })),
    HARD: [{ id: 'h0' }],
  };

  it('keeps pinned questions with their own weight and fills only the remainder', () => {
    const { picks, shortages } = planAutoFill([{ difficulty: 'EASY', count: 4, weight: 1 }, { difficulty: 'MEDIUM', count: 2, weight: 2 }], [{ questionId: 'e3', difficulty: 'EASY', weight: 5 }], pool, 's');
    expect(shortages).toEqual([]);
    expect(picks).toHaveLength(6);
    expect(picks[0]).toEqual({ questionId: 'e3', weight: 5, pinned: true });
    expect(picks.filter((p) => p.questionId === 'e3')).toHaveLength(1);
    expect(picks.filter((p) => !p.pinned && p.questionId.startsWith('e'))).toHaveLength(3);
    expect(picks.filter((p) => p.questionId.startsWith('m')).every((p) => p.weight === 2)).toBe(true);
  });

  it('never drops pinned questions, even above the quota or outside the matrix', () => {
    const pinned = [{ questionId: 'e0', difficulty: 'EASY', weight: 1 }, { questionId: 'e1', difficulty: 'EASY', weight: 1 }, { questionId: 'h0', difficulty: 'HARD', weight: 3 }];
    const { picks } = planAutoFill([{ difficulty: 'EASY', count: 1, weight: 1 }], pinned, pool, 's');
    expect(picks.map((p) => p.questionId)).toEqual(['e0', 'e1', 'h0']);
  });

  it('reports shortages counting pinned questions as available', () => {
    const { shortages } = planAutoFill([{ difficulty: 'MEDIUM', count: 5, weight: 1 }], [{ questionId: 'm0', difficulty: 'MEDIUM', weight: 1 }], pool, 's');
    expect(shortages).toEqual([{ difficulty: 'MEDIUM', requested: 5, available: 3, pinned: 1 }]);
  });
});
