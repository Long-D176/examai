import { describe, expect, it } from 'vitest';
import { ImportsController } from './imports.controller';

// K-004: ô đáp án trống không được hiểu là đáp án A.
const controller = new ImportsController({} as never, {} as never) as unknown as {
  normalize(row: Record<string, unknown>): { options: { isCorrect: boolean }[] };
};
const row = (correct_answer: unknown) => ({
  question: 'Câu hỏi nhập',
  option_A: 'Một',
  option_B: 'Hai',
  option_C: 'Ba',
  option_D: 'Bốn',
  correct_answer,
});

describe('import correct_answer', () => {
  const invalid: [unknown, string][] = [['', 'chuỗi rỗng'], ['   ', 'khoảng trắng'], [null, 'null'], [undefined, 'thiếu cột'], [false, 'boolean'], [true, 'boolean'], ['A', 'chữ'], ['4', 'ngoài khoảng'], [-1, 'số âm'], [1.5, 'số lẻ'], [[], 'mảng']];
  it.each(invalid)(
    'rejects %j (%s) as invalid_answer',
    (value, _label) => {
      expect(() => controller.normalize(row(value))).toThrow(/invalid_answer/);
    },
  );

  it.each([[0, 0], ['0', 0], [' 2 ', 2], [3, 3], ['3', 3]])('accepts %j as option index %i', (value, index) => {
    const question = controller.normalize(row(value));
    expect(question.options.map((option) => option.isCorrect)).toEqual([0, 1, 2, 3].map((position) => position === index));
  });
});
