import { describe, expect, it } from 'vitest';
import { auditSnapshotQuality, type SnapshotQuestion } from './snapshot-quality';

const question = (id: string, baseOrder: number, content: string): SnapshotQuestion => ({
  id, baseOrder, content, context: null, source: 'test', difficultySnapshot: 'EASY',
  options: ['Đáp án A', 'Đáp án B', 'Đáp án C', 'Đáp án D'].map((value, index) => ({ content: value, isCorrect: index === 0 })),
});

describe('published snapshot quality audit', () => {
  it('flags a next question embedded in an option without changing the snapshot', () => {
    const input = question('a', 0, 'Một câu hỏi có đủ nội dung?');
    input.options[1].content = 'Câu 5: Nội dung câu kế tiếp?';
    const original = JSON.stringify(input);
    expect(auditSnapshotQuality([input])[0].issues.map((issue) => issue.code)).toContain('NEXT_QUESTION_IN_OPTION');
    expect(JSON.stringify(input)).toBe(original);
  });
  it('flags both near-duplicate questions with their displayed numbers', () => {
    const findings = auditSnapshotQuality([
      question('a', 0, 'Kết quả đoạn code pandas series add fill value là gì?'),
      question('b', 4, 'Kết quả đoạn code pandas series add fill value là gì?'),
    ]);
    expect(findings.map((item) => item.questionNumber)).toEqual([1, 5]);
    expect(findings.every((item) => item.issues.some((issue) => issue.code === 'NEAR_DUPLICATE_IN_EXAM'))).toBe(true);
  });
  it('returns no findings for a clean snapshot', () => {
    expect(auditSnapshotQuality([question('a', 0, 'Thiết bị nào dùng để nhập văn bản?')])).toEqual([]);
  });
});
