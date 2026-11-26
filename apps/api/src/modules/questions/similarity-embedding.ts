import { isIP } from 'node:net';
import type { SimilarityDocument } from './similarity';

/** Optional reranking. No configured, allowed real provider means no network request. */
export async function rerankSimilar(target: SimilarityDocument, corpus: SimilarityDocument[], hits: { id: string; score: number; lexical?: number }[], env = process.env, request: typeof fetch = fetch) {
  const fallback = { method: 'lexical' as const, hits };
  if (!env.AI_EMBEDDING_MODEL?.trim() || !['openai_compatible', 'ollama', 'openai'].includes(env.AI_PROVIDER ?? '') || !hits.length) return fallback;
  try {
    const url = new URL(env.AI_BASE_URL ?? '');
    const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    const hosts = new Set(['localhost', '127.0.0.1', '::1', 'host.docker.internal', 'ollama', 'llm', ...(env.AI_LOCAL_HOSTS ?? '').split(',').map(s => s.trim().toLowerCase())]);
    if (!['http:', 'https:'].includes(url.protocol) || (!hosts.has(host) && !(isIP(host) === 4 && host.startsWith('127.')) && env.AI_ALLOW_REMOTE !== 'true')) return fallback;
    const byId = new Map(corpus.map(row => [row.id, row]));
    const docs = [target, ...hits.map(hit => byId.get(hit.id)!)];
    const response = await request(`${url.href.replace(/\/+$/, '')}/embeddings`, {
      method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(5000),
      headers: { 'content-type': 'application/json', ...(env.AI_API_KEY ? { authorization: `Bearer ${env.AI_API_KEY}` } : {}) },
      body: JSON.stringify({ model: env.AI_EMBEDDING_MODEL, input: docs.map(doc => `${doc.content}\n${doc.correctOption}`) }),
    });
    if (!response.ok) { await response.body?.cancel(); return fallback; }
    const body = await response.json() as { data?: { index: number; embedding: number[] }[] };
    if (!Array.isArray(body.data) || body.data.length !== docs.length) return fallback;
    const rows = [...body.data].sort((a, b) => a.index - b.index);
    const size = rows[0]?.embedding?.length;
    if (!size || rows.some((row, i) => row.index !== i || !Array.isArray(row.embedding) || row.embedding.length !== size || row.embedding.some(n => !Number.isFinite(n)))) return fallback;
    const norms = rows.map(row => Math.hypot(...row.embedding));
    if (norms.some(n => !n || !Number.isFinite(n))) return fallback;
    // Điểm = cosine thuần (đã hiệu chỉnh ngưỡng riêng, xem SIMILARITY_THRESHOLDS); giữ điểm lexical để xét gần trùng chữ.
    return { method: 'embedding' as const, hits: hits.map((hit, i) => {
      const cosine = rows[0].embedding.reduce((sum, n, j) => sum + n * rows[i + 1].embedding[j], 0) / (norms[0] * norms[i + 1]);
      return { ...hit, lexical: hit.lexical ?? hit.score, score: Math.max(0, Math.min(1, cosine)) };
    }).sort((a, b) => b.score - a.score || a.id.localeCompare(b.id)) };
  } catch { return fallback; }
}
