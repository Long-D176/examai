import { describe, expect, it } from 'vitest';
import { recheckRules, reviewRow, type Analysis } from '../imports/import-analysis';
import { questionRuleErrors } from './question-rules';

const options = (texts = ['A1', 'B2', 'C3', 'D4'], answer = 0) =>
  texts.map((content, i) => ({ content, isCorrect: i === answer }));
const codes = (q: Parameters<typeof questionRuleErrors>[0]) => questionRuleErrors(q).map((e) => e.code);

describe('questionRuleErrors', () => {
  it('nhận câu hợp lệ', () => {
    expect(questionRuleErrors({ content: 'Thủ đô Việt Nam?', options: options() })).toEqual([]);
  });

  it('chặn nội dung quá ngắn và quá dài', () => {
    expect(codes({ content: 'A', options: options() })).toEqual(['content_too_short']);
    expect(codes({ content: 'x'.repeat(5001), options: options() })).toEqual(['content_too_long']);
  });

  it('chặn phương án trống, trùng (không phân biệt hoa thường), dài và sai số đáp án đúng', () => {
    expect(codes({ content: 'Câu?', options: options(['a', '', 'c', 'd']) })).toContain('empty_option');
    expect(codes({ content: 'Câu?', options: options(['Một', 'MỘT', 'c', 'd']) })).toContain('duplicate_options');
    expect(codes({ content: 'Câu?', options: options(['a', 'b', 'c', 'x'.repeat(2001)]) })).toContain('option_too_long');
    expect(codes({ content: 'Câu?', options: options(undefined, -1) })).toContain('invalid_answer');
    expect(codes({ content: 'Câu?', options: options().slice(0, 3) })).toEqual(['option_count']);
  });

  it('chặn lời giải và trường phụ quá dài', () => {
    expect(codes({ content: 'Câu?', options: options(), explanation: 'x'.repeat(5001) })).toEqual(['explanation_too_long']);
    expect(codes({ content: 'Câu?', options: options(), externalId: 'x'.repeat(501) })).toEqual(['meta_too_long']);
  });
});

describe('import dùng chung bộ luật', () => {
  const raw = (question: string) => ({
    question,
    option_A: 'a',
    option_B: 'b',
    option_C: 'c',
    option_D: 'd',
    correct_answer: '0',
  });

  it('bước xem trước báo lỗi dòng mà cổng lưu câu sẽ từ chối', () => {
    const row = reviewRow(raw('A'), 1);
    expect(row.status).toBe('ERROR');
    expect(row.errors.map((e) => e.code)).toEqual(['content_too_short']);
    expect(reviewRow(raw('Câu đủ dài?'), 2).status).toBe('VALID');
  });

  it('lô đã lưu với trạng thái VALID cũ được kiểm lại theo luật hiện hành', () => {
    const stale = { ...reviewRow(raw('Câu đủ dài?'), 1) };
    stale.data = { ...stale.data, content: 'x'.repeat(6000) };
    const analysis: Analysis = { rows: [stale], hints: [] };
    expect(recheckRules(analysis).rows[0]).toMatchObject({ status: 'ERROR', errors: [{ code: 'content_too_long' }] });
  });
});
