import { expect, it } from 'vitest';
import { buildBatchMessages, buildMessages, loadSpec } from './spec';

it.each(['EASY', 'MEDIUM', 'HARD'])('chỉ dẫn %s dùng chung single và batch', difficulty => {
  const instruction = loadSpec().difficulty_instructions[difficulty.toLowerCase()];
  expect(instruction).toContain('Không hỏi lại nguyên văn một định nghĩa');
  expect(buildMessages({ context: 'Nguồn', difficulty })[1].content).toContain(instruction);
  expect(buildBatchMessages({ context: 'Nguồn', difficulty }, 5)[1].content).toContain(instruction);
});
it('độ khó chưa biết không chèn hướng dẫn sai mức', () => {
  const prompt = buildMessages({ context: 'Nguồn', difficulty: 'unknown' })[1].content;
  expect(prompt).not.toContain('Mức EASY');
  expect(prompt).not.toContain('Mức MEDIUM');
  expect(prompt).not.toContain('Mức HARD');
  expect(loadSpec().version).toBe(2);
});
