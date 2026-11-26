export const MIN_QUESTION_RESPONSES = 10;

export function analyzeQuestionMetrics(answered: number, correct: number, discriminationIndex: number | null) {
  if (answered < MIN_QUESTION_RESPONSES) return { analysisStatus: 'INSUFFICIENT_DATA' as const, correctRate: null, empiricalDifficulty: null, discriminationIndex: null };
  const correctRate = correct / answered;
  return {
    analysisStatus: (correctRate < 0.2 || correctRate > 0.9 || (discriminationIndex !== null && discriminationIndex < 0.15) ? 'NEEDS_REVIEW' : 'STABLE') as 'NEEDS_REVIEW' | 'STABLE',
    correctRate,
    empiricalDifficulty: 1 - correctRate,
    discriminationIndex,
  };
}
