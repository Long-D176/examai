/**
 * Đo gợi ý câu tương tự trên ngân hàng tham chiếu data/mcq_unified.jsonl (chỉ đọc).
 *
 * 1. Lấy N câu mẫu (tất định theo seed), nhờ model sinh cục bộ viết lại cùng ý khác chữ → cặp dương.
 * 2. Với mỗi câu viết lại: tìm trong toàn bộ ngân hàng, ghi top-K ứng viên theo từ ngữ (không đặt sàn điểm)
 *    kèm cosine embedding, để đánh giá offline mọi cách kết hợp/ngưỡng.
 * 3. Câu âm: M câu ngân hàng khác làm truy vấn (bỏ chính nó) — điểm cao nhất của chúng ước lượng báo nhầm
 *    (ngân hàng có sẵn vài cặp gần trùng thật nên đây là cận trên).
 *
 *   AI_BASE_URL=http://127.0.0.1:11434/v1 AI_MODEL=qwen3:4b-instruct-2507-q4_K_M AI_EMBEDDING_MODEL=qwen3-embedding:0.6b \
 *     pnpm exec tsx scripts/similarity-eval.ts <out-dir> [N=60] [M=150]
 *
 * Chỉ gọi endpoint cục bộ. Không in nội dung câu hỏi.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createSimilarityIndex, type SimilarityDocument } from '../apps/api/src/modules/questions/similarity';
import { createProvider, isLocalUrl, readProviderConfig } from '../apps/worker/src/provider';

const K = 30;
const BANK = join(process.cwd(), 'data', 'mcq_unified.jsonl');

function rng(seed: number) {
  return () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
}

async function embed(baseUrl: string, model: string, input: string[]): Promise<number[][]> {
  const res = await fetch(`${baseUrl.replace(/\/+$/, '')}/embeddings`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model, input }) });
  if (!res.ok) throw new Error(`embedding HTTP ${res.status}`);
  const body = (await res.json()) as { data: { index: number; embedding: number[] }[] };
  return [...body.data].sort((a, b) => a.index - b.index).map((d) => d.embedding);
}
const cosine = (a: number[], b: number[]) => { let d = 0, x = 0, y = 0; for (let i = 0; i < a.length; i++) { d += a[i] * b[i]; x += a[i] * a[i]; y += b[i] * b[i]; } return d / Math.sqrt(x * y); };
const text = (d: SimilarityDocument) => `${d.content}\n${d.correctOption}`;

async function main() {
  const [outDir, nArg = '60', mArg = '150'] = process.argv.slice(2);
  if (!outDir) throw new Error('usage: similarity-eval.ts <out-dir> [N] [M]');
  mkdirSync(outDir, { recursive: true });
  const config = readProviderConfig({ ...process.env, AI_PROVIDER: 'openai_compatible' });
  if (!isLocalUrl(config.baseUrl, config.localHosts)) throw new Error('only local endpoints');
  const embedModel = process.env.AI_EMBEDDING_MODEL ?? '';
  const provider = createProvider(config);
  const rows = readFileSync(BANK, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { id: string; question: string; options: string[]; correct_answer: number | string });
  const corpus: SimilarityDocument[] = rows.map((r) => {
    const idx = typeof r.correct_answer === 'number' ? r.correct_answer : 'ABCD'.indexOf(String(r.correct_answer).trim().toUpperCase());
    return { id: r.id, content: r.question, correctOption: r.options?.[idx] ?? '' };
  }).filter((d) => d.content.trim().length >= 15);
  const find = createSimilarityIndex(corpus);
  const random = rng(20261117);
  const order = corpus.map((d, i) => ({ i, k: random() })).sort((a, b) => a.k - b.k).map((x) => x.i);
  const positives = order.slice(0, Number(nArg)).map((i) => corpus[i]);
  const negatives = order.slice(Number(nArg), Number(nArg) + Number(mArg)).map((i) => corpus[i]);

  // Viết lại cùng ý (cache để chạy lại không cần sinh lại).
  const cacheFile = join(outDir, 'paraphrases.json');
  const cache: Record<string, string> = existsSync(cacheFile) ? JSON.parse(readFileSync(cacheFile, 'utf8')) : {};
  for (const [n, doc] of positives.entries()) {
    if (cache[doc.id]) continue;
    const res = await provider.chat([
      { role: 'system', content: 'Bạn viết lại câu hỏi trắc nghiệm tiếng Việt. Giữ nguyên ý nghĩa và đáp án, nhưng đổi cách diễn đạt: dùng từ đồng nghĩa, đổi cấu trúc câu, không chép lại cụm từ dài. Chỉ trả về JSON.' },
      { role: 'user', content: `Câu hỏi: ${doc.content}\nĐáp án đúng: ${doc.correctOption}\nTrả về JSON {"question": "...", "answer": "..."} với câu hỏi và đáp án đã viết lại.` },
    ], { temperature: 0.7, maxTokens: 400, schema: { type: 'object', properties: { question: { type: 'string' }, answer: { type: 'string' } }, required: ['question', 'answer'], additionalProperties: false }, schemaName: 'paraphrase' });
    try { const p = JSON.parse(res.content) as { question: string; answer: string }; cache[doc.id] = `${p.question}\u0000${p.answer}`; } catch { /* bỏ qua */ }
    console.log(`paraphrase ${n + 1}/${positives.length}`);
  }
  writeFileSync(cacheFile, JSON.stringify(cache, null, 1), 'utf8');

  type Row = { kind: 'pos' | 'neg'; queryId: string; targetId: string | null; candidates: { id: string; lexical: number; cosine: number | null }[] };
  const out: Row[] = [];
  const run = async (kind: Row['kind'], query: SimilarityDocument, targetId: string | null) => {
    const hits = find(query, { limit: K, minScore: 0 });
    let cos: (number | null)[] = hits.map(() => null);
    if (embedModel && hits.length) {
      const byId = new Map(corpus.map((d) => [d.id, d]));
      const vecs = await embed(config.baseUrl, embedModel, [text(query), ...hits.map((h) => text(byId.get(h.id)!))]);
      cos = hits.map((_, i) => cosine(vecs[0], vecs[i + 1]));
    }
    out.push({ kind, queryId: query.id, targetId, candidates: hits.map((h, i) => ({ id: h.id, lexical: Math.round(h.score * 1e4) / 1e4, cosine: cos[i] === null ? null : Math.round(cos[i]! * 1e4) / 1e4 })) });
  };
  for (const doc of positives) {
    const p = cache[doc.id];
    if (!p) continue;
    const [question, answer] = p.split('\u0000');
    await run('pos', { id: `para:${doc.id}`, content: question, correctOption: answer }, doc.id);
  }
  for (const doc of negatives) await run('neg', doc, null);
  writeFileSync(join(outDir, 'candidates.json'), JSON.stringify(out), 'utf8');

  // Tóm tắt nhanh: điểm của câu gốc trong ứng viên, điểm cao nhất của câu âm.
  const pos = out.filter((r) => r.kind === 'pos');
  const targetInTopK = pos.filter((r) => r.candidates.some((c) => c.id === r.targetId)).length;
  console.log(JSON.stringify({ corpus: corpus.length, positives: pos.length, negatives: out.length - pos.length, targetInLexicalTop30: targetInTopK, embedModel: embedModel || null }));
}

void main().catch((error) => { console.error(error); process.exit(1); });
