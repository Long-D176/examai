import { assessQuestionQuality, nearDuplicatePairs, type QualityIssue } from '../questions/question-quality';

export type SnapshotQuestion = {
  id: string;
  baseOrder: number;
  content: string;
  context: string | null;
  source: string;
  difficultySnapshot: string;
  options: { content: string; isCorrect: boolean }[];
};

export type SnapshotQualityFinding = {
  questionId: string;
  questionNumber: number;
  issues: QualityIssue[];
};

/** Diagnostic only: never changes a published snapshot or a recorded score. */
export function auditSnapshotQuality(questions: SnapshotQuestion[]): SnapshotQualityFinding[] {
  const byId = new Map<string, SnapshotQualityFinding>();
  for (const question of questions) {
    const issues = assessQuestionQuality({
      content: question.content,
      context: question.context,
      source: question.source,
      difficulty: question.difficultySnapshot,
      options: question.options,
    });
    if (issues.length) byId.set(question.id, { questionId: question.id, questionNumber: question.baseOrder + 1, issues });
  }
  for (const pair of nearDuplicatePairs(questions)) {
    for (const [id, otherId] of [[pair.firstId, pair.secondId], [pair.secondId, pair.firstId]]) {
      const question = questions.find((item) => item.id === id)!;
      const other = questions.find((item) => item.id === otherId)!;
      const finding = byId.get(id) ?? { questionId: id, questionNumber: question.baseOrder + 1, issues: [] };
      finding.issues.push({ code: 'NEAR_DUPLICATE_IN_EXAM', severity: 'WARNING', message: `Nội dung gần trùng câu ${other.baseOrder + 1} trong cùng đề` });
      byId.set(id, finding);
    }
  }
  return [...byId.values()].sort((a, b) => a.questionNumber - b.questionNumber);
}
