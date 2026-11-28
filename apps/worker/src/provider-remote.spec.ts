import { afterEach, describe, expect, it, vi } from 'vitest';
import { createProvider, isSlotRecoverable, ProviderError, readProviderConfig } from './provider';

// Các ca hợp đồng/retry dùng fetch giả và tắt RPM; bucket được kiểm riêng bằng fake timer.
const gemini = { AI_RPM_LIMIT: '0', AI_PROVIDER: 'openai_compatible', AI_BASE_URL: 'https://generativelanguage.googleapis.com/v1beta/openai', AI_ALLOW_REMOTE: 'true', AI_MODEL: 'gemini-2.5-flash', AI_API_KEY: 'test-key' };
const ok = () => new Response(JSON.stringify({ choices: [{ message: { content: '{}' } }], usage: { prompt_tokens: 3, completion_tokens: 2 } }), { status: 200 });
const limited = (retryAfter = '0') => new Response('{}', { status: 429, headers: { 'retry-after': retryAfter } });

function stubFetch(...responses: Response[]) {
  const bodies: Record<string, unknown>[] = [];
  const urls: string[] = [];
  const fn = vi.fn(async (url: string, init: RequestInit) => {
    urls.push(url);
    bodies.push(JSON.parse(String(init.body)));
    return responses.shift() ?? ok();
  });
  vi.stubGlobal('fetch', fn);
  return { fn, bodies, urls };
}

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe('Provider với endpoint OpenAI của Gemini', () => {
  it('429 theo phút Retry-After 1 vẫn thử lại', async () => {
    vi.useFakeTimers();
    const { fn } = stubFetch(limited('1'), ok());
    const pending = createProvider(readProviderConfig({ ...gemini, AI_BASE_URL: 'https://minute.example/v1' })).chat([]);
    await vi.advanceTimersByTimeAsync(999);
    expect(fn).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    await pending;
    expect(fn).toHaveBeenCalledTimes(2);
  });
  it.each([
    ['requests per day', undefined, undefined],
    ['Please retry in 13h52m24.84s.', undefined, 49945],
    ['quota', '601', 601],
  ])('quota không cứu slot, thử model dự phòng: %s', async (message, header, seconds) => {
    const quota = () => new Response(JSON.stringify({ error: { message } }), { status: 429, headers: header ? { 'retry-after': header } : {} });
    const { fn } = stubFetch(quota(), quota());
    const config = readProviderConfig({ ...gemini, AI_FALLBACK_MODELS: 'backup' });
    await expect(createProvider(config).chat([])).rejects.toMatchObject({ code: 'PROVIDER_QUOTA_EXHAUSTED', retryAfterSeconds: seconds });
    expect(fn).toHaveBeenCalledTimes(2);
    expect(isSlotRecoverable(new ProviderError('PROVIDER_QUOTA_EXHAUSTED'))).toBe(false);
  });
  it('nhận body lỗi dạng mảng như Gemini thật trả về (đo 2026-11-29)', async () => {
    // Endpoint OpenAI của Gemini bọc lỗi trong mảng; bản đầu chỉ đọc object nên coi nhầm là 429 theo phút.
    const message = 'You exceeded your current quota ... Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_requests, limit: 500, model: gemini-3.1-flash-lite, description: Generate content requests per day limit exceeded on Free Tier. See https://aistudio.google.com/docs/rate-limits.\nPlease retry in 13h52m24.841407309s.';
    const quota = () => new Response(JSON.stringify([{ error: { code: 429, message, status: 'RESOURCE_EXHAUSTED' } }]), { status: 429 });
    const { fn } = stubFetch(quota());
    await expect(createProvider(readProviderConfig(gemini)).chat([])).rejects.toMatchObject({ code: 'PROVIDER_QUOTA_EXHAUSTED', retryAfterSeconds: 49945 });
    expect(fn).toHaveBeenCalledTimes(1);
  });
  it('model dự phòng còn quota trả kết quả bình thường', async () => {
    const { fn } = stubFetch(new Response(JSON.stringify({ error: { message: 'per day' } }), { status: 429 }), ok());
    await expect(createProvider(readProviderConfig({ ...gemini, AI_FALLBACK_MODELS: 'backup' })).chat([])).resolves.toMatchObject({ content: '{}' });
    expect(fn).toHaveBeenCalledTimes(2);
  });
  it('vòng retry lỗi 5xx không gọi lại model đã hết quota', async () => {
    const { fn, bodies } = stubFetch(new Response(JSON.stringify({ error: { message: 'per day' } }), { status: 429 }), new Response('{}', { status: 500 }), ok());
    await expect(createProvider(readProviderConfig({ ...gemini, AI_FALLBACK_MODELS: 'backup' })).chat([])).resolves.toMatchObject({ content: '{}' });
    expect(fn).toHaveBeenCalledTimes(3);
    expect(bodies.map(body => body.model)).toEqual(['gemini-2.5-flash', 'backup', 'backup']);
  });
  it('429 Retry-After hoãn cả model khác cùng endpoint', async () => {
    vi.useFakeTimers();
    const { fn } = stubFetch(limited('1'), ok());
    const config = readProviderConfig({ ...gemini, AI_BASE_URL: 'https://bucket-shared.example/v1', AI_RATE_LIMIT_RETRIES: '0', AI_TIMEOUT_RETRIES: '0' });
    await expect(createProvider(config).chat([{ role: 'user', content: 'x' }])).rejects.toThrow('PROVIDER_HTTP_429');
    const second = createProvider(config, 'model-khac').chat([{ role: 'user', content: 'x' }]);
    await vi.advanceTimersByTimeAsync(999);
    expect(fn).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    await second;
    expect(fn).toHaveBeenCalledTimes(2);
  });
  it('không gửi trường riêng của vLLM/llama.cpp ra API ngoài, vẫn tắt suy nghĩ', async () => {
    const { bodies, urls } = stubFetch(ok());
    await createProvider(readProviderConfig(gemini)).chat([{ role: 'user', content: 'x' }]);
    expect(urls[0]).toBe('https://generativelanguage.googleapis.com/v1beta/openai/chat/completions');
    expect(bodies[0]).not.toHaveProperty('chat_template_kwargs');
    expect(bodies[0].reasoning_effort).toBe('none');
  });
  it('AI_REASONING_EFFORT=omit bỏ hẳn trường reasoning_effort', async () => {
    const { bodies } = stubFetch(ok());
    await createProvider(readProviderConfig({ ...gemini, AI_REASONING_EFFORT: 'omit' })).chat([{ role: 'user', content: 'x' }]);
    expect(bodies[0]).not.toHaveProperty('reasoning_effort');
  });
  it('máy cục bộ vẫn nhận chat_template_kwargs như trước', async () => {
    const { bodies } = stubFetch(ok());
    await createProvider(readProviderConfig({ ...gemini, AI_BASE_URL: 'http://127.0.0.1:11434/v1', AI_ALLOW_REMOTE: 'false' })).chat([{ role: 'user', content: 'x' }]);
    expect(bodies[0].chat_template_kwargs).toEqual({ enable_thinking: false });
  });
  it('thử lại khi 429 rồi thành công', async () => {
    const { fn } = stubFetch(limited(), limited(), ok());
    const result = await createProvider(readProviderConfig(gemini)).chat([{ role: 'user', content: 'x' }]);
    expect(result.content).toBe('{}');
    expect(fn).toHaveBeenCalledTimes(3);
  });
  it('hết lượt thử lại thì báo mã 429 rõ ràng', async () => {
    const { fn } = stubFetch(limited(), limited());
    const provider = createProvider(readProviderConfig({ ...gemini, AI_RATE_LIMIT_RETRIES: '1' }));
    const error = await provider.chat([{ role: 'user', content: 'x' }]).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ProviderError);
    expect((error as ProviderError).code).toBe('PROVIDER_HTTP_429');
    expect(fn).toHaveBeenCalledTimes(2);
  });
});
