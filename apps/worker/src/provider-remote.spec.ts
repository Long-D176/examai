import { afterEach, describe, expect, it, vi } from 'vitest';
import { createProvider, ProviderError, readProviderConfig } from './provider';

const gemini = { AI_PROVIDER: 'openai_compatible', AI_BASE_URL: 'https://generativelanguage.googleapis.com/v1beta/openai', AI_ALLOW_REMOTE: 'true', AI_MODEL: 'gemini-2.5-flash', AI_API_KEY: 'test-key' };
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

afterEach(() => vi.unstubAllGlobals());

describe('Provider với endpoint OpenAI của Gemini', () => {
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
