import { describe, expect, it } from 'vitest';
import { buildDifficultyMessages, difficultySchema, parseDifficulty } from './difficulty';

describe('difficulty proposal', () => {
  it('builds a prompt with the rubric, the four options and the answer, and no document text', () => {
    const [system, user] = buildDifficultyMessages('Khóa chính là gì?', ['a1', 'b2', 'c3', 'd4'], 'B');
    expect(system.content).toContain('EASY');
    expect(system.content).toContain('HARD');
    expect(user.content.split('\n')).toEqual(['Câu hỏi: Khóa chính là gì?', 'A. a1', 'B. b2', 'C. c3', 'D. d4', 'Đáp án: B']);
  });
  it('restricts the schema to the three levels', () => {
    expect(difficultySchema.properties.do_kho.enum).toEqual(['EASY', 'MEDIUM', 'HARD']);
  });
  it.each([
    ['{"do_kho":"EASY","ly_do":"nhớ định nghĩa"}', 'EASY'],
    ['```json\n{"do_kho":"hard","ly_do":"tính bao đóng"}\n```', 'HARD'],
    ['<think>x</think>{"do_kho":"MEDIUM","ly_do":""}', 'MEDIUM'],
  ])('parses %s', (content, expected) => expect(parseDifficulty(content)?.difficulty).toBe(expected));
  it.each(['{"do_kho":"UNKNOWN","ly_do":""}', '{"do_kho":"VERY_HARD"}', 'không phải JSON', '{}'])('returns undefined for %s instead of guessing', (content) => {
    expect(parseDifficulty(content)).toBeUndefined();
  });
});
