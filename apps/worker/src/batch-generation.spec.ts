import { expect, it } from 'vitest';
import { batchSize, generateBatch, generationMode, windowGroups } from './batch-generation';
import { generateForWindow } from './generate';
import type { ChatProvider } from './provider';
import { buildBatchMessages, buildMessages } from './spec';

const window = { text: 'TLS bắt đầu bằng ClientHello.', sources: [] };
const good = { question: 'Máy khách gửi thông điệp nào đầu tiên trong TLS?', options: ['ServerHello', 'ClientHello', 'Finished', 'Certificate'], answer: 'B', explanation: 'TLS bắt đầu bằng ClientHello.' };
function fake(questions: unknown[]) {
  const calls: string[] = [];
  const provider: ChatProvider = { name: 'fake', model: 'fake', async chat(_messages, opts) {
    calls.push(opts?.schemaName ?? '');
    return { content: JSON.stringify(opts?.schemaName === 'mcq_batch' ? { questions } : opts?.schemaName === 'mcq' ? good : opts?.schemaName === 'self_check' ? { answer: 'B', evidence: window.text } : { dung: false, trich: '' }), latencyMs: 1, promptTokens: 1, completionTokens: 1, usedSchema: true };
  } };
  return { provider, calls };
}
it('lô hợp lệ vẫn tự kiểm và kiểm đủ ba phương án sai', async () => {
  const { provider, calls } = fake([good]);
  const batch = await generateBatch(provider, { context: window.text }, 1, new AbortController().signal);
  const outcome = await generateForWindow(provider, window, { existing: [], maxAttempts: 1, initialGeneration: batch.items[0] });
  expect(outcome.mode).toBe('batch');
  expect(outcome.validationErrors).toEqual([]);
  expect(calls).toEqual(['mcq_batch', 'self_check', 'distractor_check', 'distractor_check', 'distractor_check']);
});
it.each([null, { ...good, options: ['x'] }, { ...good, options: ['x', 'x', 'y', 'z'] }])('phần tử hỏng quay về single: %j', async item => {
  const { provider, calls } = fake([item]);
  const batch = await generateBatch(provider, { context: window.text }, 1, new AbortController().signal);
  const outcome = await generateForWindow(provider, window, { existing: [], maxAttempts: 1, initialGeneration: batch.items[0] });
  expect(outcome.mode).toBe('single');
  expect(outcome.validationErrors).toEqual([]);
  expect(calls.filter(c => c === 'mcq')).toHaveLength(1);
});
it('câu trùng trong lô không được giữ làm fallback', async () => {
  const { provider } = fake([good, good]);
  const batch = await generateBatch(provider, { context: window.text }, 2, new AbortController().signal);
  const existing: [string, string][] = [];
  await generateForWindow(provider, window, { existing, maxAttempts: 1, initialGeneration: batch.items[0] });
  const second = await generateForWindow(provider, window, { existing, maxAttempts: 1, initialGeneration: batch.items[1] });
  expect(second.payload).toBeUndefined();
  expect(second.failures).toEqual(['duplicate_in_job', 'duplicate_in_job']);
});
it.each(['self_check', 'distractor_check'])('trượt %s của phần tử lô chỉ sinh lại slot đó bằng single', async kind => {
  const { provider, calls } = fake([good]);
  const chat = provider.chat;
  let rejected = false;
  provider.chat = async (messages, opts) => {
    const result = await chat(messages, opts);
    if (!rejected && opts?.schemaName === kind) {
      rejected = true;
      result.content = JSON.stringify(kind === 'self_check' ? { answer: 'A', evidence: window.text } : { dung: true, trich: window.text });
    }
    return result;
  };
  const batch = await generateBatch(provider, { context: window.text }, 1, new AbortController().signal);
  const outcome = await generateForWindow(provider, window, { existing: [], maxAttempts: 1, initialGeneration: batch.items[0] });
  expect(outcome.mode).toBe('single');
  expect(outcome.validationErrors).toEqual([]);
  expect(calls.filter(c => c === 'mcq_batch')).toHaveLength(1);
  expect(calls.filter(c => c === 'mcq')).toHaveLength(1);
});
it.each(['Văn bản trước JSON\n%s\nVăn bản sau JSON', '<think>Suy nghĩ {ẩn}</think>\n```json\n%s\n```'])('bỏ wrapper và chữ thừa của lô: %s', async wrapper => {
  const { provider } = fake([good]);
  const chat = provider.chat;
  provider.chat = async (messages, opts) => {
    const result = await chat(messages, opts);
    return { ...result, content: wrapper.replace('%s', result.content) };
  };
  const batch = await generateBatch(provider, { context: window.text }, 1, new AbortController().signal);
  expect(JSON.parse(batch.items[0].content)).toEqual(good);
});
it('JSON lô hỏng vẫn trả đúng số slot thiếu để sinh lại riêng', async () => {
  const { provider } = fake([]);
  const chat = provider.chat;
  provider.chat = async (messages, opts) => ({ ...await chat(messages, opts), content: 'không phải JSON' });
  const batch = await generateBatch(provider, { context: window.text }, 2, new AbortController().signal);
  expect(batch.items.map(item => item.content)).toEqual(['null', 'null']);
});
it('cấu hình và nhóm giữ cùng window tuần tự, khác window độc lập', () => {
  expect(generationMode({ AI_BASE_URL: 'http://127.0.0.1' })).toBe('single');
  expect(generationMode({ AI_BASE_URL: 'https://example.test' })).toBe('batch');
  expect(generationMode({ AI_GENERATION_MODE: 'single' })).toBe('single');
  expect(batchSize('99')).toBe(10);
  expect(batchSize('bad')).toBe(5);
  expect(batchSize('0')).toBe(5);
  expect(windowGroups([0, 1, 2], [window, { ...window, text: 'khác' }, window])).toEqual([[0, 2], [1]]);
  const input = { context: window.text, avoid: [['Câu cũ', 'Đáp án cũ']] as [string, string][] };
  expect(buildBatchMessages(input, 5)[1].content).toContain('tạo 5 câu');
  expect(buildBatchMessages(input, 5)[1].content).toContain('Câu cũ');
  expect(buildMessages(input)[1].content).not.toContain('tạo 5 câu');
});
