import { expect, it, vi } from 'vitest';
import { distractorCheckMode, generateForWindow } from './generate';
import { parseBatchedDistractorCheck } from './spec';
import { questionReview } from './question-review';
const good = { question: 'Máy khách gửi thông điệp nào đầu tiên trong TLS?', options: ['ServerHello', 'ClientHello', 'Finished', 'Certificate'], answer: 'B', explanation: 'Tài liệu nêu TLS bắt đầu bằng ClientHello.' };
const window = { text: 'Giao thức TLS bắt đầu bằng thông điệp ClientHello do máy khách gửi.', sources: [] };
function provider(mismatch = false) {
  return { name: 'fake', model: 'fake', chat: vi.fn(async (_messages, opts) => ({
    content: JSON.stringify(opts.schemaName === 'mcq' ? good : opts.schemaName === 'self_check' ? { answer: mismatch ? 'A' : 'B', evidence: window.text } : opts.schemaName === 'distractor_check' ? { dung: false, trich: '' } : ['A', 'C', 'D'].map(letter => ({ letter, supported: false, quote: '' }))),
    promptTokens: 1, completionTokens: 1, latencyMs: 1, usedSchema: true,
  })) };
}
it.each([['batched', 3], ['separate', 5], ['parallel', 5], [undefined, 5]] as const)('%s uses exactly %i provider calls', async (distractorCheck, calls) => {
  const p = provider(); const result = await generateForWindow(p, window, { maxAttempts: 1, existing: [], distractorCheck });
  expect(result.validationErrors).toEqual([]); expect(result.modelCalls).toBe(calls); expect(p.chat).toHaveBeenCalledTimes(calls);
  const review = questionReview(result.payload!, result.payload!, result.selfCheck, false);
  expect(review.rows.map(row => row.status)).toEqual(['NOT_CONFIRMED', 'KEY', 'NOT_CONFIRMED', 'NOT_CONFIRMED']);
  expect(review.rows[1].quote).toBe(window.text);
  expect(review.attention).toBe(false);
});
it('enhanced instructions only change distractor prompts without additional calls', async () => {
  const p = provider();
  await generateForWindow(p, window, { maxAttempts: 1, existing: [], enhancedReview: true });
  expect(p.chat).toHaveBeenCalledTimes(5);
  for (const [messages, options] of p.chat.mock.calls) {
    expect(messages[0].content.includes('biểu thức tương đương')).toBe(options.schemaName === 'distractor_check');
  }
});
it('a mismatch does not imply the remaining options were checked', async () => {
  const result = await generateForWindow(provider(true), window, { maxAttempts: 1, existing: [] });
  const review = questionReview(result.payload!, result.payload!, result.selfCheck, false);
  expect(review.rows.map(row => row.status)).toEqual(['MISMATCH', 'UNCHECKED', 'UNCHECKED', 'UNCHECKED']);
  expect(review.attention).toBe(true);
});
it('defaults to the separate check (batched raised false alarms 12/38 in the 2026-11-17 measurement)', () => {
  expect(distractorCheckMode(undefined)).toBe('separate');
  expect(distractorCheckMode('')).toBe('separate');
  expect(distractorCheckMode('nonsense')).toBe('separate');
  expect(distractorCheckMode(' Batched ')).toBe('batched');
});
it('separate mode stops at the first supported distractor while retries remain', async () => {
  const p = provider();
  const base = p.chat.getMockImplementation()!;
  p.chat.mockImplementation(async (messages, opts) => opts.schemaName === 'distractor_check'
    ? { content: JSON.stringify({ dung: true, trich: window.text }), promptTokens: 1, completionTokens: 1, latencyMs: 1, usedSchema: true }
    : base(messages, opts));
  const result = await generateForWindow(p, window, { maxAttempts: 2, existing: [] });
  // Lượt 1: sinh + tự kiểm + một lần kiểm (A bị khẳng định, bỏ qua C, D). Lượt cuối: sinh + tự kiểm + đủ 3 lần kiểm.
  expect(result.modelCalls).toBe(3 + 5);
  expect(result.validationErrors).toEqual(['multiple_correct:A,C,D']);
});
it('skips distractors on final self-check mismatch', async () => {
  const p = provider(true); const result = await generateForWindow(p, window, { maxAttempts: 1, existing: [] });
  expect(result.modelCalls).toBe(2); expect(result.validationErrors).toEqual(['self_check_mismatch:A']);
});
it('reserves candidates synchronously across concurrent generation', async () => {
  const p = provider(); const existing: [string, string][] = [];
  const results = await Promise.all([0, 1].map(() => generateForWindow(p, window, { maxAttempts: 1, existing })));
  expect(results.filter(r => r.payload && !r.validationErrors.length)).toHaveLength(1);
  expect(results.filter(r => !r.payload && r.failures.includes('duplicate_in_job'))).toHaveLength(1);
  expect(existing).toHaveLength(1);
});
it('requires complete unique letters and real quotes', () => {
  const rows = ['A', 'C', 'D'].map(letter => ({ letter, supported: true, quote: window.text }));
  expect(parseBatchedDistractorCheck(JSON.stringify(rows), window.text, ['A', 'C', 'D'])).toEqual(['A', 'C', 'D']);
  expect(parseBatchedDistractorCheck(JSON.stringify(rows.map(r => ({ ...r, quote: 'trích dẫn bịa đặt' }))), window.text, ['A', 'C', 'D'])).toEqual([]);
  expect(parseBatchedDistractorCheck(JSON.stringify([rows[0], rows[0], rows[2]]), window.text, ['A', 'C', 'D'])).toBeNull();
  expect(parseBatchedDistractorCheck('[]', window.text, ['A', 'C', 'D'])).toBeNull();
});
it('always checks distractors after a matching self-check', async () => {
  const p = provider(); const result = await generateForWindow(p, window, { maxAttempts: 1, existing: [] });
  expect(result.validationErrors).toEqual([]); expect(result.modelCalls).toBe(5); expect(result.selfCheck?.agrees).toBe(true);
});
it('still rejects a self-check mismatch without checking distractors', async () => {
  const p = provider(true); const result = await generateForWindow(p, window, { maxAttempts: 1, existing: [] });
  expect(result.validationErrors).toEqual(['self_check_mismatch:A']);
});
