import { expect, it, vi } from 'vitest';
import { rerankSimilar } from './similarity-embedding';
const target = { id: '', content: 'câu hỏi', correctOption: 'đáp án' };
const corpus = [{ ...target, id: 'a' }, { ...target, id: 'b' }];
const hits = [{ id: 'a', score: 0.8 }, { id: 'b', score: 0.7 }];
const env = { AI_PROVIDER: 'ollama', AI_BASE_URL: 'http://localhost:11434/v1', AI_EMBEDDING_MODEL: 'fake' };
it('does not send unconfigured, mock, or unauthorized remote requests', async () => {
  const request = vi.fn();
  for (const config of [{}, { ...env, AI_PROVIDER: 'mock' }, { ...env, AI_BASE_URL: 'https://outside.example/v1' }]) expect((await rerankSimilar(target, corpus, hits, config, request)).method).toBe('lexical');
  expect(request).not.toHaveBeenCalled();
});
it('reranks lexical candidates with a fake embedding provider', async () => {
  const request = vi.fn().mockResolvedValue(new Response(JSON.stringify({ data: [{ index: 2, embedding: [1, 0] }, { index: 0, embedding: [1, 0] }, { index: 1, embedding: [0, 1] }] })));
  const result = await rerankSimilar(target, corpus, hits, env, request);
  expect(result.method).toBe('embedding'); expect(result.hits[0].id).toBe('b');
  // Điểm là cosine thuần, lexical được giữ lại để xét gần trùng chữ.
  expect(result.hits[0]).toMatchObject({ id: 'b', score: 1, lexical: 0.7 });
  expect(result.hits[1]).toMatchObject({ id: 'a', score: 0, lexical: 0.8 });
  expect(request.mock.calls[0][1].redirect).toBe('manual');
});
it.each(['timeout', 'redirect', 'malformed'])('falls back silently on %s', async mode => {
  const request = vi.fn(async () => { if (mode === 'timeout') throw new Error('timeout'); return mode === 'redirect' ? new Response('', { status: 307 }) : new Response('{"data":[]}'); });
  expect(await rerankSimilar(target, corpus, hits, env, request)).toEqual({ method: 'lexical', hits });
});
