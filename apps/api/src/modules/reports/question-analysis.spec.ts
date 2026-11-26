import { describe, expect, it } from 'vitest';
import { analyzeQuestionMetrics } from './question-analysis';

describe('question analysis threshold', () => {
  it.each([0, 1, 9])('shows insufficient data for %i answers', (answered) => {
    expect(analyzeQuestionMetrics(answered, answered, 0.5)).toEqual({ analysisStatus: 'INSUFFICIENT_DATA', correctRate: null, empiricalDifficulty: null, discriminationIndex: null });
  });
  it('computes rates from a fixed 10-answer sample', () => {
    expect(analyzeQuestionMetrics(10, 6, 0.3)).toEqual({ analysisStatus: 'STABLE', correctRate: 0.6, empiricalDifficulty: 0.4, discriminationIndex: 0.3 });
    expect(analyzeQuestionMetrics(10, 1, 0.3).analysisStatus).toBe('NEEDS_REVIEW');
  });
});
