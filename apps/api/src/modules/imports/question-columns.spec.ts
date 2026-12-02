import { describe, expect, it } from 'vitest';
import { questionColumn } from './question-columns';

describe('tên cột nhập câu hỏi', () => {
  it.each([
    ['option_a', 'option_A'],
    [' Option-B ', 'option_B'],
    ['optionC', 'option_C'],
    ['D', 'option_D'],
    ['dap_an_a', 'option_A'],
    ['Phương án B', 'option_B'],
    ['CÂU HỎI', 'question'],
    ['Correct Answer', 'correct_answer'],
    ['External_ID', 'externalId'],
    ['SOURCE-TYPE', 'sourceType'],
    ['bloom_level', 'bloomLevel'],
    ['Content HTML', 'contentHtml'],
    ['constructor', undefined],
    ['ghi chú nội bộ', undefined],
  ])('ánh xạ %s thành %s', (input, expected) => {
    expect(questionColumn(input)).toBe(expected);
  });
});
