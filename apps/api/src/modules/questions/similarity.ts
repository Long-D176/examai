/** Pure lexical index. Keep worker/src/similarity.ts identical (parity test). */
export type SimilarityMethod = 'lexical' | 'embedding';
export type SimilarityLevel = 'NEAR_DUPLICATE' | 'SIMILAR';
/**
 * Ngưỡng hiệu chỉnh 2026-11-17 (scripts/similarity-eval.ts, 60 câu viết lại cùng ý + 150 câu đối chứng, ngân hàng 1.278 câu):
 * - lexical: thứ hạng tốt (câu gốc đứng đầu 55/60) nhưng điểm thấp; ≥ 0,45 bắt 37/60 câu viết lại (ngưỡng cũ 0,65 chỉ 5/60).
 * - embedding (qwen3-embedding:0.6b, cosine): ≥ 0,80 bắt 56/60; các cặp đối chứng vượt 0,86 khi xem tay hầu hết là cùng điểm kiến thức.
 * Điểm embedding là cosine thuần; hai thang không so trực tiếp với nhau.
 */
export const SIMILARITY_THRESHOLDS: Record<SimilarityMethod, { similar: number; near: number }> = {
  lexical: { similar: 0.45, near: 0.8 },
  embedding: { similar: 0.8, near: 0.9 },
};
export const NEAR_DUPLICATE_SCORE = SIMILARITY_THRESHOLDS.lexical.near;
export const SIMILAR_SCORE = SIMILARITY_THRESHOLDS.lexical.similar;
export type SimilarityDocument = { id: string; content: string; correctOption: string };
/** Gần trùng khi điểm theo phương pháp đạt ngưỡng gần trùng, hoặc trùng chữ rất cao (lexical ≥ 0,8) dù dùng embedding. */
export function similarityLevel(score: number, method: SimilarityMethod = 'lexical', lexical = method === 'lexical' ? score : 0): SimilarityLevel {
  return score >= SIMILARITY_THRESHOLDS[method].near || lexical >= SIMILARITY_THRESHOLDS.lexical.near ? 'NEAR_DUPLICATE' : 'SIMILAR';
}
/** Ngưỡng hiển thị. SIMILARITY_MIN_SCORE chỉ ghi đè ngưỡng lexical; embedding dùng ngưỡng hiệu chỉnh riêng. */
export function similarityMinScore(value?: string, method: SimilarityMethod = 'lexical'): number {
  if (method === 'embedding') return SIMILARITY_THRESHOLDS.embedding.similar;
  const n = Number(value);
  return value?.trim() && Number.isFinite(n) && n >= 0 && n <= 1 ? n : SIMILAR_SCORE;
}
export function normalizeSimilarity(text: string): string {
  return text.normalize('NFC').toLocaleLowerCase('vi').replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
}
function features(doc: SimilarityDocument) {
  const text = normalizeSimilarity(`${doc.content} ${doc.correctOption}`);
  const words = text.split(' ').filter(Boolean);
  const terms = new Map<string, number>();
  for (const term of [...words, ...words.slice(1).map((w, i) => `${words[i]} ${w}`)]) terms.set(term, (terms.get(term) ?? 0) + 1);
  const chars = [...text];
  const grams = new Set(chars.length < 3 ? (text ? [text] : []) : chars.slice(2).map((_, i) => chars.slice(i, i + 3).join('')));
  return { terms, grams };
}
export function createSimilarityIndex(corpus: SimilarityDocument[]) {
  const rows = corpus.map(features);
  const inverted = new Map<string, number[]>();
  rows.forEach((row, i) => row.terms.forEach((_, term) => { const ids = inverted.get(term) ?? []; ids.push(i); inverted.set(term, ids); }));
  const idf = (term: string) => 1 + Math.log((corpus.length + 1) / ((inverted.get(term)?.length ?? 0) + 1));
  const vector = (terms: Map<string, number>) => new Map([...terms].map(([term, count]) => [term, (1 + Math.log(count)) * idf(term)]));
  const norm = (v: Map<string, number>) => Math.sqrt([...v.values()].reduce((sum, n) => sum + n * n, 0));
  const vectors = rows.map(row => vector(row.terms));
  const norms = vectors.map(norm);
  return (target: SimilarityDocument, { limit = 5, minScore = 0.5, existenceOnly = false }: { limit?: number; minScore?: number; existenceOnly?: boolean } = {}) => {
    const query = features(target); const v = vector(query.terms); const magnitude = norm(v);
    function* candidates() {
      const seen = new Set<number>();
      for (const term of [...query.terms.keys()].sort((a, b) => (inverted.get(a)?.length ?? 0) - (inverted.get(b)?.length ?? 0))) for (const i of inverted.get(term) ?? []) {
        if (!seen.has(i)) { seen.add(i); yield i; }
      }
    }
    const hits: { id: string; score: number; matchedOn: string[] }[] = [];
    for (const i of candidates()) {
      if (corpus[i].id === target.id) continue;
      let dot = 0; v.forEach((weight, term) => { dot += weight * (vectors[i].get(term) ?? 0); });
      let intersection = 0; query.grams.forEach(g => { if (rows[i].grams.has(g)) intersection++; });
      const union = query.grams.size + rows[i].grams.size - intersection;
      const cosine = magnitude && norms[i] ? dot / (magnitude * norms[i]) : 0;
      const score = Math.min(1, Math.max(0, 0.6 * cosine + 0.4 * (union ? intersection / union : 0)));
      if (score >= minScore) {
        hits.push({ id: corpus[i].id, score, matchedOn: ['content', 'correctOption'] });
        // Hints only need existence; ranked searches retain their full ordering.
        if (existenceOnly && hits.length >= limit && limit > 0) return hits;
      }
    }
    return hits.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id)).slice(0, Math.max(0, limit));
  };
}
export function findSimilar(target: SimilarityDocument, corpus: SimilarityDocument[], options?: { limit?: number; minScore?: number }) {
  return createSimilarityIndex(corpus)(target, options);
}
