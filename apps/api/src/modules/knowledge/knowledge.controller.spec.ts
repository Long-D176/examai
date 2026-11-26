import { describe, expect, it } from 'vitest';
import { KnowledgeController } from './knowledge.controller';
describe('Knowledge chunking', () => {
  const controller = new KnowledgeController({} as never);
  it('stops for text shorter than chunk size', () => expect(controller.chunk('ngắn', 100, 20)).toEqual(['ngắn']));
  it('handles empty text', () => expect(controller.chunk('', 100, 20)).toEqual([]));
  it('uses overlap without an infinite loop', () => expect(controller.chunk('abcdefghij', 6, 2)).toEqual(['abcdef', 'efghij']));
  it('keeps the page number of every chunk and restarts ordinals per page', () =>
    expect(controller.chunkPages([{ page: 1, text: 'abcdefghij' }, { page: 3, text: 'xyz' }, { page: 4, text: '' }], 6, 2)).toEqual([
      { page: 1, ordinal: 0, text: 'abcdef' },
      { page: 1, ordinal: 1, text: 'efghij' },
      { page: 3, ordinal: 0, text: 'xyz' },
    ]));
});
