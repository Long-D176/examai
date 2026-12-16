import { expect, it } from 'vitest';
import { shuffleOptions } from './generate';
import { questionReview } from './question-review';

const original = {
  question: 'Phụ thuộc hàm nào tương đương với biểu thức trên?',
  options: ['X → YZ', 'X -> Y ∪ Z', 'Z → X', 'Y → X'], answer: 0,
  explanation: 'Theo định nghĩa.', context: 'Nguồn nêu rõ phụ thuộc hàm X → YZ.', sources: [],
};
const check = {
  answer: 'A', agrees: true, evidenceInContext: true, evidence: original.context,
  checks: {
    B: { supported: true, quote: 'Trích dẫn không có thật' },
    C: { supported: false, quote: original.context },
    D: { supported: false, quote: '' },
  },
};

it('tracks the displayed options after shuffling, flags union equivalence and drops invented citations', () => {
  let moved = false;
  for (let i = 0; i < 20; i++) {
    const shown = shuffleOptions(original, String(i)).payload;
    moved ||= shown.answer !== original.answer;
    const review = questionReview(original, shown, check, true);
    const alt = shown.options.indexOf(original.options[1]);
    expect(review.attention).toBe(true);
    expect(review.rows[shown.answer]).toEqual({ status: 'KEY', quote: original.context, similar: alt });
    expect(review.rows[alt]).toEqual({ status: 'ALTERNATIVE', quote: null, similar: shown.answer });
    expect(review.rows[shown.options.indexOf('Z → X')].status).toBe('COUNTEREVIDENCE');
    expect(review.rows[shown.options.indexOf('Y → X')].status).toBe('NOT_CONFIRMED');
  }
  expect(moved).toBe(true);
});
it('does not treat unrelated notation as equivalent outside functional dependencies', () => {
  const item = { ...original, question: 'Ký hiệu nào?' };
  const review = questionReview(item, item, undefined, false);
  expect(review.rows.every(r => r.similar === null && r.status === 'UNCHECKED')).toBe(true);
  expect(review.attention).toBe(true);
});
it('warns about missing key evidence without blocking a valid candidate', () => {
  const item = { ...original, options: ['Một', 'Hai', 'Ba', 'Bốn'] };
  const review = questionReview(item, item, { ...check, evidence: '', checks: { ...check.checks, B: check.checks.D } }, false);
  expect(review.rows[0].quote).toBeNull();
  expect(review.attention).toBe(true);
});
