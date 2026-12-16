import { afterEach, describe, expect, it } from 'vitest';
import { joinOverlapping, selectContextWindows, type SourceChunk } from './chunks';
import { completion, isDistractorCheck, isSelfCheck, NOT_SUPPORTED, startFakeOpenAi, type FakeResponder } from './fake-openai';
import { generateForWindow, retryFocus, shuffleOptions, type CandidatePayload } from './generate';
import { createProvider, isLocalUrl, ProviderError, readProviderConfig, resetProviderCooldowns } from './provider';

const chunk = (i: number, page = 1, doc = 'd1', text?: string): SourceChunk => ({ id: `c${doc}${page}-${i}`, documentId: doc, sourceName: `${doc}.pdf`, page, ordinal: i, text: text ?? `Đoạn ${doc}/${page}/${i}. `.repeat(20) });

describe('selectContextWindows', () => {
  it('spreads windows across the whole document instead of the first chunks', () => {
    const chunks = Array.from({ length: 40 }, (_, i) => chunk(i));
    const windows = selectContextWindows(chunks, 4, 1, 5000);
    expect(windows.map((w) => w.sources[0].ordinal)).toEqual([5, 15, 25, 35]);
  });
  it('joins adjacent chunks up to minChars and records every source', () => {
    const chunks = [chunk(0, 1, 'd1', 'a'.repeat(500)), chunk(1, 1, 'd1', 'b'.repeat(500)), chunk(2, 1, 'd1', 'c'.repeat(500))];
    const [w] = selectContextWindows(chunks, 1, 900, 3000);
    expect(w.sources.map((s) => s.ordinal)).toEqual([1, 2]);
    expect(w.sources[0]).toMatchObject({ documentId: 'd1', sourceName: 'd1.pdf', page: 1, chunkId: 'cd11-1' });
  });
  it('never joins chunks from different documents or non-adjacent pages', () => {
    const chunks = [chunk(0, 1, 'd1', 'x'.repeat(100)), chunk(0, 1, 'd2', 'y'.repeat(100)), chunk(0, 3, 'd2', 'z'.repeat(100))];
    const windows = selectContextWindows(chunks, 3, 5000, 9000);
    expect(windows.every((w) => w.sources.length === 1)).toBe(true);
  });
  it('reuses windows when fewer chunks than questions, and handles empty input', () => {
    expect(selectContextWindows([chunk(0)], 3)).toHaveLength(3);
    expect(selectContextWindows([], 3)).toEqual([]);
    expect(selectContextWindows([chunk(0, 1, 'd1', '   ')], 2)).toEqual([]);
  });
  it('removes the overlap repeated at the start of the next chunk', () => {
    const a = 'Mở đầu. ' + 'x'.repeat(30) + ' phần chồng lấn dài hơn hai mươi ký tự';
    const b = 'phần chồng lấn dài hơn hai mươi ký tự và phần tiếp theo';
    expect(joinOverlapping(a, b)).toBe('Mở đầu. ' + 'x'.repeat(30) + ' phần chồng lấn dài hơn hai mươi ký tự và phần tiếp theo');
    expect(joinOverlapping('abc', 'def')).toBe('abc\ndef');
  });
});

describe('provider configuration', () => {
  it.each([
    ['http://localhost:11434/v1', true],
    ['http://127.0.0.1:8080/v1', true],
    ['http://[::1]:11434/v1', true],
    ['http://host.docker.internal:11434/v1', true],
    ['http://ollama:11434/v1', true],
    ['https://api.openai.com/v1', false],
    ['http://localhost.evil.com/v1', false],
    ['http://10.0.0.5/v1', false],
    ['file:///etc/passwd', false],
    ['not a url', false],
  ])('isLocalUrl(%s) = %s', (url, ok) => expect(isLocalUrl(url)).toBe(ok));

  const base = { AI_PROVIDER: 'openai_compatible', AI_BASE_URL: 'http://127.0.0.1:11434/v1', AI_MODEL: 'qwen3:4b' };
  const codeOf = (env: Record<string, string>) => {
    try { createProvider(readProviderConfig(env)); return 'ok'; } catch (e) { return (e as ProviderError).code; }
  };
  it('refuses a remote endpoint unless explicitly allowed', () => {
    expect(codeOf({ ...base, AI_BASE_URL: 'https://api.example.com/v1' })).toBe('REMOTE_ENDPOINT_NOT_ALLOWED');
    expect(codeOf({ ...base, AI_BASE_URL: 'https://api.example.com/v1', AI_ALLOW_REMOTE: 'true' })).toBe('ok');
    expect(codeOf({ ...base, AI_BASE_URL: 'http://gpu-box:8000/v1', AI_LOCAL_HOSTS: 'gpu-box' })).toBe('ok');
  });
  it('reports clear codes for missing configuration', () => {
    expect(codeOf({ ...base, AI_PROVIDER: 'magic' })).toBe('UNKNOWN_PROVIDER');
    expect(codeOf({ ...base, AI_BASE_URL: '' })).toBe('AI_BASE_URL_NOT_CONFIGURED');
    expect(codeOf({ ...base, AI_MODEL: '' })).toBe('AI_MODEL_NOT_CONFIGURED');
    expect(codeOf(base)).toBe('ok');
  });
});

describe('fallback models', () => {
  let close: (() => Promise<void>) | undefined;
  afterEach(async () => { await close?.(); close = undefined; resetProviderCooldowns(); });
  async function setup(responder: FakeResponder, extra: Record<string, string> = {}) {
    const server = await startFakeOpenAi(responder);
    close = server.close;
    const provider = createProvider(readProviderConfig({ AI_PROVIDER: 'openai_compatible', AI_BASE_URL: server.baseUrl, AI_MODEL: 'main', AI_FALLBACK_MODELS: 'backup', AI_RATE_LIMIT_RETRIES: '0', AI_REQUEST_TIMEOUT_MS: '300', ...extra }));
    return { provider, requests: server.requests };
  }
  const msg = [{ role: 'user' as const, content: 'x' }];

  it('switches to the fallback model when the main one hangs, then keeps using it', async () => {
    const { provider, requests } = await setup((body) => (body.model === 'main' ? 'hang' : { body: completion('ok') }));
    await expect(provider.chat(msg)).resolves.toMatchObject({ content: 'ok' });
    expect(provider.model).toBe('backup');
    await provider.chat(msg);
    expect(requests.map((r) => r.model)).toEqual(['main', 'backup', 'backup']);
  });
  it('falls back on 503 but not on a non-transient error', async () => {
    const busy = await setup((body) => (body.model === 'main' ? { status: 503, body: {} } : { body: completion('ok') }));
    await expect(busy.provider.chat(msg)).resolves.toMatchObject({ content: 'ok' });
    await close?.(); resetProviderCooldowns();
    const bad = await setup(() => ({ status: 401, body: {} }));
    await expect(bad.provider.chat(msg)).rejects.toMatchObject({ code: 'PROVIDER_HTTP_401' });
    expect(bad.requests).toHaveLength(1);
  });
  it('reports the main model error when every model is overloaded', async () => {
    const { provider } = await setup((body) => (body.model === 'main' ? 'hang' : { status: 503, body: {} }));
    await expect(provider.chat(msg)).rejects.toMatchObject({ code: 'PROVIDER_TIMEOUT' });
  });
});

const CONTEXT = 'Giao thức TLS bắt đầu bằng thông điệp ClientHello do máy khách gửi. Máy chủ trả lời bằng ServerHello.';
const WINDOW = { text: CONTEXT, sources: [{ chunkId: 'c1', documentId: 'd1', sourceName: 'tls.pdf', page: 2, ordinal: 0 }] };
const GOOD = { question: 'Máy khách gửi thông điệp nào đầu tiên trong TLS?', options: ['ServerHello', 'ClientHello', 'Finished', 'Certificate'], answer: 'B', explanation: 'Tài liệu nêu TLS bắt đầu bằng ClientHello.' };
const CHECK = (answer: string) => completion(JSON.stringify({ answer, evidence: 'Giao thức TLS bắt đầu bằng thông điệp ClientHello do máy khách gửi.' }));

describe('generateForWindow against a fake OpenAI-compatible server', () => {
  let close: (() => Promise<void>) | undefined;
  afterEach(async () => { await close?.(); close = undefined; });
  async function run(responder: FakeResponder, opts: { maxAttempts?: number; timeoutMs?: number; existing?: string[] } = {}) {
    const server = await startFakeOpenAi(responder);
    close = server.close;
    const provider = createProvider(readProviderConfig({ AI_PROVIDER: 'openai_compatible', AI_BASE_URL: server.baseUrl, AI_MODEL: 'fake', AI_REQUEST_TIMEOUT_MS: String(opts.timeoutMs ?? 5000) }));
    const outcome = await generateForWindow(provider, WINDOW, { subject: 'Mạng', difficulty: 'MEDIUM', distractorCheck: 'separate', maxAttempts: opts.maxAttempts ?? 3, existing: (opts.existing ?? []).map((q) => [q, 'ClientHello'] as [string, string]) });
    return { outcome, requests: server.requests };
  }

  it('returns a valid candidate with sources, tokens and thinking disabled', async () => {
    const { outcome, requests } = await run((body) => (isDistractorCheck(body) ? { body: NOT_SUPPORTED } : isSelfCheck(body) ? { body: CHECK('B') } : { body: completion(JSON.stringify(GOOD)) }));
    expect(outcome.validationErrors).toEqual([]);
    expect(outcome.payload).toMatchObject({ answer: 1, options: GOOD.options, context: CONTEXT, sources: WINDOW.sources });
    expect(outcome).toMatchObject({ attempts: 1, promptTokens: 26, completionTokens: 26, usedSchema: true, selfCheck: { answer: 'B', agrees: true, evidenceInContext: true, distractorsSupported: [] } });
    // 1 lần sinh + 1 tự kiểm + 3 lần kiểm phương án sai, mỗi lần chỉ một phương án.
    expect(requests).toHaveLength(5);
    expect(requests.filter(isDistractorCheck).map((r) => (r.messages as { content: string }[])[1].content.match(/Phương án cần xét: "(.*)"/)?.[1])).toEqual(['ServerHello', 'Finished', 'Certificate']);
    expect(requests.every((r) => r.reasoning_effort === 'none')).toBe(true);
    const userPrompt = (requests[0].messages as { content: string }[])[1].content;
    expect(userPrompt).toContain('Độ khó: trung bình');
    // Lần tự kiểm không được chứa đáp án hay lời giải.
    expect(JSON.stringify(requests[1])).not.toContain(GOOD.explanation);
  });

  it('retries broken JSON and succeeds within the limit', async () => {
    let gen = 0;
    const { outcome } = await run((body) => {
      if (isDistractorCheck(body)) return { body: NOT_SUPPORTED };
      if (isSelfCheck(body)) return { body: CHECK('B') };
      gen++;
      return { body: completion(gen === 1 ? '<think>…</think> không phải JSON' : '```json\n' + JSON.stringify(GOOD) + '\n```') };
    });
    expect(outcome).toMatchObject({ attempts: 2, failures: ['invalid_json'], validationErrors: [] });
  });

  it('gives up after maxAttempts of garbage with no candidate', async () => {
    const { outcome, requests } = await run(() => ({ body: completion('rác') }), { maxAttempts: 3 });
    expect(outcome.payload).toBeUndefined();
    expect(outcome.failures).toEqual(['invalid_json', 'invalid_json', 'invalid_json']);
    expect(requests).toHaveLength(3);
  });

  it('keeps a self-check mismatch as a candidate with validationErrors', async () => {
    const { outcome } = await run((body) => (isSelfCheck(body) ? { body: CHECK('A') } : { body: completion(JSON.stringify(GOOD)) }), { maxAttempts: 2 });
    expect(outcome.payload?.answer).toBe(1);
    expect(outcome.validationErrors).toEqual(['self_check_mismatch:A']);
    expect(outcome.failures).toEqual(['self_check_mismatch', 'self_check_mismatch']);
  });

  it('rejects catch-all options and duplicates within the job', async () => {
    const catchAll = { ...GOOD, options: ['ServerHello', 'ClientHello', 'Finished', 'Tất cả đều đúng'] };
    const first = await run(() => ({ body: completion(JSON.stringify(catchAll)) }), { maxAttempts: 1 });
    expect(first.outcome.validationErrors).toEqual(['catch_all_option']);
    await close?.(); close = undefined;
    const dup = await run((body) => (isSelfCheck(body) ? { body: CHECK('B') } : { body: completion(JSON.stringify(GOOD)) }), { maxAttempts: 1, existing: ['máy khách gửi thông điệp nào đầu tiên trong tls?'] });
    // Câu trùng không được giữ làm ứng viên: slot để trống thay vì hiện thêm một bản của câu đã có.
    expect(dup.outcome.payload).toBeUndefined();
    expect(dup.outcome.failures).toEqual(['duplicate_in_job']);
  });

  it('falls back to tolerant parsing when json_schema is rejected', async () => {
    const { outcome, requests } = await run((body) => {
      if (body.response_format) return { status: 400, body: { error: 'unsupported' } };
      return { body: isDistractorCheck(body) ? NOT_SUPPORTED : isSelfCheck(body) ? CHECK('B') : completion('<think>x</think>' + JSON.stringify(GOOD)) };
    });
    expect(outcome.validationErrors).toEqual([]);
    expect(outcome.usedSchema).toBe(false);
    expect(requests.filter((r) => r.response_format)).toHaveLength(1); // chỉ thử schema một lần
  });

  it('throws PROVIDER_TIMEOUT when the endpoint hangs', async () => {
    await expect(run(() => 'hang', { timeoutMs: 300 })).rejects.toMatchObject({ code: 'PROVIDER_TIMEOUT' });
  });

  it('throws PROVIDER_HTTP_500 and PROVIDER_BAD_RESPONSE', async () => {
    await expect(run(() => ({ status: 500, body: {} }))).rejects.toMatchObject({ code: 'PROVIDER_HTTP_500' });
    await close?.(); close = undefined;
    await expect(run(() => ({ raw: 'not json' }))).rejects.toMatchObject({ code: 'PROVIDER_BAD_RESPONSE' });
  });

  it('refuses to follow a redirect so document text never leaves the allowed endpoint', async () => {
    const target = await startFakeOpenAi(() => ({ body: completion(JSON.stringify(GOOD)) }));
    try {
      const { outcome } = await run(() => ({ status: 307, headers: { location: `${target.baseUrl}/chat/completions` } })).catch((e: ProviderError) => ({ outcome: e }));
      expect((outcome as ProviderError).code).toBe('PROVIDER_REDIRECT_REFUSED');
      expect(target.requests).toHaveLength(0);
    } finally {
      await target.close();
    }
  });
  it('throws PROVIDER_UNREACHABLE when nothing listens', async () => {
    const provider = createProvider(readProviderConfig({ AI_PROVIDER: 'ollama', AI_BASE_URL: 'http://127.0.0.1:9/v1', AI_MODEL: 'm', AI_REQUEST_TIMEOUT_MS: '3000' }));
    await expect(generateForWindow(provider, WINDOW, { maxAttempts: 1, existing: [] })).rejects.toBeInstanceOf(ProviderError);
  });
});

describe('shuffleOptions', () => {
  const payload: CandidatePayload = { question: 'Q?', options: ['w', 'x', 'y', 'z'], answer: 1, explanation: 'Phương án B đúng; các phương án A, C và D sai.', context: '', sources: [] };
  it('keeps the correct option text correct and rewrites letter references', () => {
    for (const seed of ['s1', 's2', 's3', 's4', 's5']) {
      const { payload: out, shuffled } = shuffleOptions(payload, seed);
      expect(shuffled).toBe(true);
      expect(out.options[out.answer]).toBe('x');
      expect([...out.options].sort()).toEqual(['w', 'x', 'y', 'z']);
      const letter = 'ABCD'[out.answer];
      expect(out.explanation.startsWith(`Phương án ${letter} đúng`)).toBe(true);
      const wrong = out.explanation.match(/các phương án ([A-D]), ([A-D]) và ([A-D])/)!.slice(1).sort();
      expect(wrong).toEqual('ABCD'.split('').filter((l) => l !== letter));
    }
  });
  it('is deterministic per seed and balances positions', () => {
    expect(shuffleOptions(payload, 'job:1')).toEqual(shuffleOptions(payload, 'job:1'));
    const counts = [0, 0, 0, 0];
    for (let i = 0; i < 400; i++) counts[shuffleOptions(payload, `job:${i}`).payload.answer]++;
    expect(Math.min(...counts)).toBeGreaterThan(60);
  });
  it('rewrites lowercase letter references too', () => {
    const lower = { ...payload, explanation: 'Vậy đáp án b đúng, phương án a sai.' };
    for (const seed of ['s1', 's2', 's3', 's4', 's5']) {
      const { payload: out } = shuffleOptions(lower, seed);
      const m = out.explanation.match(/đáp án ([A-Da-d]) đúng, phương án ([A-Da-d]) sai/)!;
      expect(m[1].toUpperCase()).toBe('ABCD'[out.answer]);
      expect(out.options['ABCD'.indexOf(m[2].toUpperCase())]).toBe('w');
    }
  });
  it('does not touch letters inside words such as "hoặc"', () => {
    const joined = { ...payload, explanation: 'Không chọn đáp án a hoặc c vì sai; đáp án b đúng.' };
    for (const seed of ['s1', 's2', 's3', 's4', 's5']) {
      const { payload: out } = shuffleOptions(joined, seed);
      const m = out.explanation.match(/^Không chọn đáp án ([A-D]) hoặc ([A-D]) vì sai; đáp án ([A-D]) đúng\.$/)!;
      expect(m).not.toBeNull();
      expect([out.options['ABCD'.indexOf(m[1])], out.options['ABCD'.indexOf(m[2])]]).toEqual(['w', 'y']);
      expect('ABCD'.indexOf(m[3])).toBe(out.answer);
    }
  });
  it('does not shuffle when bare letters make the mapping ambiguous', () => {
    const sets = { ...payload, options: ['{A, E}', '{A, D}', '{E}', '{D}'], explanation: 'Bao đóng là {A, E, D}.' };
    expect(shuffleOptions(sets, 'x').shuffled).toBe(false);
  });
});

describe('quality rules in the generation loop', () => {
  let close: (() => Promise<void>) | undefined;
  afterEach(async () => { await close?.(); close = undefined; });
  async function run(responder: FakeResponder, maxAttempts = 3, existing: [string, string][] = []) {
    const server = await startFakeOpenAi(responder);
    close = server.close;
    const provider = createProvider(readProviderConfig({ AI_PROVIDER: 'openai_compatible', AI_BASE_URL: server.baseUrl, AI_MODEL: 'fake', AI_REQUEST_TIMEOUT_MS: '5000' }));
    return { outcome: await generateForWindow(provider, WINDOW, { distractorCheck: 'separate', maxAttempts, existing }), requests: server.requests };
  }

  it('rejects a question whose distractor the document also supports, then retries', async () => {
    let gen = 0;
    const { outcome } = await run((body) => {
      if (isDistractorCheck(body)) {
        const supported = gen === 1 && (body.messages as { content: string }[])[1].content.includes('"ServerHello"');
        return { body: supported ? completion(JSON.stringify({ dung: true, trich: 'Máy chủ trả lời bằng ServerHello.' })) : NOT_SUPPORTED };
      }
      if (isSelfCheck(body)) return { body: CHECK('B') };
      gen++;
      return { body: completion(JSON.stringify(GOOD)) };
    });
    expect(outcome.failures).toEqual(['multiple_correct']);
    expect(outcome).toMatchObject({ attempts: 2, validationErrors: [] });
  });

  it('keeps a multiple-correct candidate with validationErrors when attempts run out', async () => {
    const { outcome } = await run((body) => {
      if (isDistractorCheck(body)) return { body: completion(JSON.stringify({ dung: true, trich: 'Máy chủ trả lời bằng ServerHello.' })) };
      return { body: isSelfCheck(body) ? CHECK('B') : completion(JSON.stringify(GOOD)) };
    }, 1);
    expect(outcome.validationErrors).toEqual(['multiple_correct:A,C,D']);
    expect(outcome.payload?.answer).toBe(1);
  });

  it('retries a correct answer that is much longer than the distractors, but accepts it on the last attempt', async () => {
    const long = { ...GOOD, options: ['ServerHello', 'ClientHello là thông điệp đầu tiên do máy khách gửi để mở phiên TLS', 'Finished', 'Certificate'] };
    const { outcome } = await run((body) => {
      if (isDistractorCheck(body)) return { body: NOT_SUPPORTED };
      return { body: isSelfCheck(body) ? CHECK('B') : completion(JSON.stringify(long)) };
    }, 2);
    expect(outcome.failures).toEqual(['correct_much_longer']);
    expect(outcome).toMatchObject({ attempts: 2, validationErrors: [] });
  });

  it('treats a near-duplicate of an earlier question with the same answer as duplicate_in_job', async () => {
    const earlier: [string, string][] = [['Máy khách gửi thông điệp nào đầu tiên khi mở phiên TLS?', 'ClientHello']];
    const { outcome, requests } = await run(() => ({ body: completion(JSON.stringify(GOOD)) }), 1, earlier);
    expect(outcome.payload).toBeUndefined();
    expect(outcome.failures).toEqual(['duplicate_in_job']);
    expect(requests).toHaveLength(1);
  });

  it('selects a different source fact after duplicates and handles short contexts', () => {
    const used = 'Bản ghi A ánh xạ tên miền tới địa chỉ IPv4.';
    const other = 'TTL quyết định thời hạn lưu trong bộ nhớ đệm.';
    const existing: [string, string][] = [[used, 'IPv4']];
    expect(retryFocus(used + ' ' + other, existing, 1)).toBe(other);
    expect(retryFocus(used + ' ' + other, existing, 2)).toBe(used);
    expect(retryFocus('DNS', existing, 1)).toBe('');
  });

  it('lists earlier questions in the prompt and raises the temperature after a duplicate', async () => {
    const earlier: [string, string][] = [['Máy khách gửi thông điệp nào đầu tiên khi mở phiên TLS?', 'ClientHello']];
    const other = { ...GOOD, question: 'Máy chủ trả lời ClientHello bằng thông điệp nào?', options: ['ClientHello', 'ServerHello', 'Finished', 'Certificate'], answer: 'B' };
    let generations = 0;
    const { outcome, requests } = await run((body) => {
      if (isDistractorCheck(body)) return { body: NOT_SUPPORTED };
      if (isSelfCheck(body)) return { body: CHECK('B') };
      return { body: completion(JSON.stringify(generations++ === 0 ? GOOD : other)) };
    }, 2, earlier);
    expect(outcome.failures).toEqual(['duplicate_in_job']);
    expect(outcome.payload?.question).toBe(other.question);
    const gens = requests.filter((r) => !isSelfCheck(r) && !isDistractorCheck(r));
    const user = (r: Record<string, unknown>) => (r.messages as { role: string; content: string }[]).find((m) => m.role === 'user')!.content;
    expect(user(gens[0])).toContain('CÁC CÂU ĐÃ CÓ TRONG LƯỢT NÀY');
    expect(user(gens[0])).toContain('- Máy khách gửi thông điệp nào đầu tiên khi mở phiên TLS? (đáp án: ClientHello)');
    expect(user(gens[0])).not.toContain('Câu trước bị trùng');
    expect(user(gens[1])).toContain('Câu trước bị trùng');
    expect(gens.map((r) => r.temperature)).toEqual([0.7, 0.85]);
  });
});
