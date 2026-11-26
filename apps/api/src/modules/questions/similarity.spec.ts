import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createSimilarityIndex, findSimilar, normalizeSimilarity, similarityLevel, similarityMinScore } from './similarity';
const target = { id: 'target', content: 'Máy khách gửi thông điệp nào đầu tiên trong TLS?', correctOption: 'ClientHello' };
describe('Vietnamese similarity', () => {
  it('normalizes NFC and punctuation without removing Vietnamese accents', () => {
    expect(normalizeSimilarity('  CÂU, hỏi! '.normalize('NFD'))).toBe('câu hỏi');
  });
  it('ranks verbatim, reordered, changed numeric and different answers above unrelated topics', () => {
    const corpus = [
      { ...target, id: 'exact' },
      { ...target, id: 'order', content: 'Trong TLS máy khách gửi thông điệp đầu tiên nào?' },
      { ...target, id: 'number', content: 'Máy khách gửi thông điệp nào đầu tiên trong TLS 1.3?' },
      { ...target, id: 'answer', correctOption: 'ServerHello' },
      { id: 'other', content: 'Quang hợp xảy ra ở bộ phận nào của cây?', correctOption: 'Lá cây' },
    ];
    const hits = findSimilar(target, corpus, { minScore: 0 });
    expect(hits[0].id).toBe('exact'); expect(hits[0].score).toBeCloseTo(1);
    for (const id of ['order', 'number', 'answer']) expect(hits.find(h => h.id === id)!.score).toBeGreaterThan(0.5);
    expect(hits.find(h => h.id === 'answer')!.score).toBeLessThan(1);
    expect(findSimilar(target, corpus).some(h => h.id === 'other')).toBe(false);
  });
  it('excludes self, limits and indexes thousands without pairwise comparisons', () => {
    const corpus = Array.from({ length: 4000 }, (_, i) => ({ ...target, id: String(i) }));
    const find = createSimilarityIndex(corpus);
    expect(find({ ...target, id: '0' })).toHaveLength(5);
    expect(find({ ...target, id: '0' }).some(h => h.id === '0')).toBe(false);
    expect(findSimilar({ id: '', content: '', correctOption: '' }, corpus)).toEqual([]);
  });
  it('validates the configurable threshold', () => {
    expect(similarityMinScore()).toBe(0.45); expect(similarityMinScore('NaN')).toBe(0.45);
    expect(similarityMinScore('0.7')).toBe(0.7); expect(similarityMinScore('2')).toBe(0.45);
    // Ghi đè chỉ áp cho lexical; embedding dùng ngưỡng cosine đã hiệu chỉnh.
    expect(similarityMinScore('0.3', 'embedding')).toBe(0.8);
  });
  it('levels by method and treats very high word overlap as near duplicate either way', () => {
    expect(similarityLevel(0.79)).toBe('SIMILAR'); expect(similarityLevel(0.8)).toBe('NEAR_DUPLICATE');
    expect(similarityLevel(0.85, 'embedding', 0.4)).toBe('SIMILAR');
    expect(similarityLevel(0.9, 'embedding', 0.4)).toBe('NEAR_DUPLICATE');
    expect(similarityLevel(0.82, 'embedding', 0.85)).toBe('NEAR_DUPLICATE');
  });
  it('keeps the standalone worker copy identical', () => {
    expect(readFileSync(resolve(__dirname, '../../../../worker/src/similarity.ts'), 'utf8')).toBe(readFileSync(resolve(__dirname, 'similarity.ts'), 'utf8'));
  });
});

it('existence-only lookup preserves threshold and leaves ranked lookup unchanged', () => {
  const corpus = [{id: 'a',content:'học máy dữ liệu',correctOption:'mô hình'}, {id:'b',content:'học máy dữ liệu',correctOption:'mô hình'}];
  const lookup=createSimilarityIndex(corpus);
  const target={id:'new',content:'học máy dữ liệu',correctOption:'mô hình'};
  expect(lookup(target,{limit:1,minScore:.8,existenceOnly:true})).toHaveLength(1);
  expect(lookup(target,{limit:2,minScore:.8})).toHaveLength(2);
});
