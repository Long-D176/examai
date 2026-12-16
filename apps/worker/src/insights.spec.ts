import { expect, it } from 'vitest';
import { parseImprovement } from './insights';

const input = { question: 'Chọn đúng?', context: 'RAM là bộ nhớ tạm thời.', options: ['a','b','c','d'], answer: 0 };
const valid = { quote: input.context, reason: 'Làm rõ thuật ngữ', question: 'Bộ nhớ nào tạm thời?', options: ['RAM','ROM','SSD','HDD'], answer: 0, explanation: input.context };
it('retains an exact supporting passage', () => expect(parseImprovement(JSON.stringify(valid), input)).toEqual(valid));
it.each([{ quote: 'Không có trong nguồn' }, { answer: 4 }, { options: ['A','a','C','D'] }, { ...input }])('rejects unsafe or unchanged suggestions %#', change => {
  expect(() => parseImprovement(JSON.stringify({ ...valid, ...change }), input)).toThrow();
});
