import { describe, expect, it } from 'vitest';
import { assessQuestionQuality, legacyQuestionFingerprint, matchesQualityFilter, nearDuplicatePairs, questionFingerprint } from './question-quality';

const valid = { content: 'Tổng của hai và ba bằng bao nhiêu?', difficulty: 'EASY', options: [
  { content: 'Năm', isCorrect: true }, { content: 'Bốn', isCorrect: false },
  { content: 'Sáu', isCorrect: false }, { content: 'Bảy', isCorrect: false },
] };

describe('question quality', () => {
  it('accepts a structurally valid question', () => expect(assessQuestionQuality(valid)).toEqual([]));
  it('blocks a missing option', () => expect(assessQuestionQuality({ ...valid, options: valid.options.slice(1) })).toContainEqual(expect.objectContaining({ code: 'OPTION_COUNT', severity: 'ERROR' })));
  it('flags the next question embedded in an answer', () => expect(assessQuestionQuality({ ...valid, options: [{ content: 'Câu 5: nội dung tiếp theo', isCorrect: true }, ...valid.options.slice(1)] })).toContainEqual(expect.objectContaining({ code: 'NEXT_QUESTION_IN_OPTION', severity: 'WARNING' })));
  it('flags a missing image for manual review', () => expect(assessQuestionQuality({ ...valid, content: 'Quan sát hình sau và chọn đáp án đúng.' })).toContainEqual(expect.objectContaining({ code: 'MISSING_IMAGE', severity: 'WARNING' })));
  it('flags a stem that points to missing material', () => {
    expect(assessQuestionQuality({ ...valid, content: 'Cho dữ liệu đầu vào và model như sau:' })).toContainEqual(expect.objectContaining({ code: 'MISSING_MATERIAL', severity: 'WARNING' }));
    expect(assessQuestionQuality({ ...valid, content: 'Cho dữ liệu đầu vào và model như sau:', context: 'x = [1, 2, 3]' }).map((issue) => issue.code)).not.toContain('MISSING_MATERIAL');
  });
  it('flags options copied into the stem that differ from the stored options', () => {
    const stem = 'Câu nào đúng? A. Năm B. Bốn C. Sáu D. Bảy';
    expect(assessQuestionQuality({ ...valid, content: stem }).map((issue) => issue.code)).not.toContain('OPTIONS_MISMATCH');
    expect(assessQuestionQuality({ ...valid, content: 'Câu nào đúng? A. Một B. Hai C. Sáu D. Bảy' })).toContainEqual(expect.objectContaining({ code: 'OPTIONS_MISMATCH', severity: 'WARNING' }));
  });
  it('finds near duplicates with Jaccard word overlap', () => expect(nearDuplicatePairs([{ id: 'a', content: 'Trong toán học tổng của hai và ba bằng bao nhiêu?' }, { id: 'b', content: 'Trong toán học tổng của hai và ba bằng bao nhiêu!' }])).toHaveLength(1));
  it('distinguishes short expressions and disregards spacing around operators', () => {
    const questions = ['1+1 = ?', '2+2 = ?', '3+3 = ?', '5-1 = ?', '2*3 = ?'].map((content, index) => ({ id: String(index), content }));
    expect(nearDuplicatePairs(questions)).toEqual([]);
    expect(nearDuplicatePairs([...questions, { id: 'copy', content: '1 + 1=?' }])).toEqual([{ firstId: '0', secondId: 'copy', similarity: 1 }]);
    expect(nearDuplicatePairs([{ id: 'a', content: '?' }, { id: 'b', content: '!' }])).toEqual([]);
  });
  it('distinguishes identical prompts with disjoint answer choices', () => {
    const content = 'Trong toán học tổng của hai và ba bằng bao nhiêu?';
    expect(nearDuplicatePairs([{ id: 'a', content, options: [{ content: '5' }] }, { id: 'b', content, options: [{ content: '3' }] }])).toEqual([]);
  });
});

describe('AI audit flags', () => {
  const question = { content: 'Phép hợp A ∪ B là gì?', difficulty: 'EASY', options: [
    { content: 'Thuộc A không thuộc B', isCorrect: false },
    { content: 'Không thuộc A và B', isCorrect: false },
    { content: 'Thuộc cả A và B', isCorrect: true },
    { content: 'Thuộc A hoặc B', isCorrect: false },
  ] };
  const audit = { flags: ['self_check_mismatch', 'multiple_correct'], selfCheckAnswer: 'D', distractorsSupported: ['D'], fingerprint: legacyQuestionFingerprint(question) };
  it('reports AI warnings when the question is unchanged since the audit', () => {
    const issues = assessQuestionQuality({ ...question, aiAudit: audit });
    expect(issues.map((i) => i.code)).toEqual(['AI_ANSWER_MISMATCH', 'AI_MULTIPLE_CORRECT']);
    expect(issues.every((i) => i.severity === 'WARNING')).toBe(true);
    expect(issues[0].message).toContain('model chọn D');
    expect(matchesQualityFilter(issues, 'AI_ANSWER_MISMATCH')).toBe(true);
    expect(matchesQualityFilter(issues, 'errors')).toBe(false);
  });
  it('drops stale flags once the answer or text was edited', () => {
    const fixed = { ...question, options: question.options.map((o, i) => ({ ...o, isCorrect: i === 3 })) };
    expect(assessQuestionQuality({ ...fixed, aiAudit: audit })).toEqual([]);
    expect(assessQuestionQuality({ ...question, content: question.content + ' (sửa)', aiAudit: audit })).toEqual([]);
  });
  it('drops stale flags when the attached document text was edited (fingerprint v2)', () => {
    const withContext = { ...question, context: 'Phép hợp gồm phần tử thuộc A hoặc B.' };
    const v2 = { ...audit, fingerprintVersion: 2, fingerprint: questionFingerprint(withContext) };
    expect(assessQuestionQuality({ ...withContext, aiAudit: v2 }).map((i) => i.code)).toEqual(['AI_ANSWER_MISMATCH', 'AI_MULTIPLE_CORRECT']);
    expect(assessQuestionQuality({ ...withContext, context: 'Tài liệu đã sửa.', aiAudit: v2 })).toEqual([]);
  });
  it('keeps legacy (v1) audits valid regardless of context', () => {
    expect(assessQuestionQuality({ ...question, context: 'bất kỳ', aiAudit: audit })).toHaveLength(2);
  });
  it('ignores missing or malformed audit data and audits without flags', () => {
    expect(assessQuestionQuality({ ...question, aiAudit: null })).toEqual([]);
    expect(assessQuestionQuality({ ...question, aiAudit: { flags: 'x' } })).toEqual([]);
    expect(assessQuestionQuality({ ...question, aiAudit: { ...audit, flags: [] } })).toEqual([]);
  });
  it('fingerprint ignores whitespace differences but not answer changes', () => {
    const spaced = { ...question, content: '  Phép hợp   A ∪ B là gì? ' };
    expect(questionFingerprint(spaced)).toBe(questionFingerprint(question));
    expect(questionFingerprint({ ...question, options: [...question.options].reverse() })).not.toBe(questionFingerprint(question));
  });
});
