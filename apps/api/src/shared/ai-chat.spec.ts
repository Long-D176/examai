import { describe, expect, it, vi } from 'vitest';
import { aiChat, allowedChatUrl, withAiSlot } from './ai-chat';
describe('import AI transport', () => {
  it('blocks remote hosts, credentials, unsafe schemes unless explicitly enabled', () => {
    for (const url of ['https://example.com/v1', 'file:///tmp', 'http://user:secret@localhost/v1'])
      expect(allowedChatUrl({ AI_BASE_URL: url })).toBeUndefined();
    expect(allowedChatUrl({ AI_BASE_URL: 'http://127.0.0.2:11434/v1' })).toContain(
      '/chat/completions',
    );
    expect(
      allowedChatUrl({ AI_BASE_URL: 'http://local-model/v1', AI_LOCAL_HOSTS: 'local-model' }),
    ).toBeTruthy();
    expect(
      allowedChatUrl({ AI_BASE_URL: 'https://example.com/v1', AI_ALLOW_REMOTE: 'true' }),
    ).toBeTruthy();
  });
  it('does not call network for mock or disallowed provider', async () => {
    const request = vi.fn();
    expect(await aiChat([], {}, { AI_PROVIDER: 'mock' }, request)).toBeUndefined();
    expect(request).not.toHaveBeenCalled();
  });
  it('sets manual redirect, timeout, schema and parses response', async () => {
    const request = vi
      .fn()
      .mockResolvedValue({
        ok: true,
        json: async () => ({ choices: [{ message: { content: '{}' } }] }),
      });
    expect(
      await aiChat(
        [],
        {},
        { AI_PROVIDER: 'openai_compatible', AI_BASE_URL: 'http://localhost/v1', AI_MODEL: 'local' },
        request,
      ),
    ).toEqual({ content: '{}', model: 'local' });
    expect(request.mock.calls[0][1]).toMatchObject({
      redirect: 'manual',
      signal: expect.any(AbortSignal),
    });
  });
  it('falls back without exposing provider errors', async () => {
    expect(
      await aiChat(
        [],
        {},
        { AI_PROVIDER: 'openai_compatible', AI_BASE_URL: 'http://localhost/v1', AI_MODEL: 'local' },
        vi.fn().mockRejectedValue(new Error('sensitive')),
      ),
    ).toBeUndefined();
  });
  it('limits concurrent calls across batches to two, including failures', async () => {
    let running = 0,
      max = 0;
    await Promise.all(
      Array.from({ length: 12 }, () =>
        withAiSlot(async () => {
          running++;
          max = Math.max(max, running);
          await new Promise((resolve) => setTimeout(resolve, 2));
          running--;
        }),
      ),
    );
    expect(max).toBe(2);
    await expect(
      withAiSlot(async () => {
        throw new Error('fail');
      }),
    ).rejects.toThrow('fail');
    expect(await withAiSlot(async () => 42)).toBe(42);
  });
});
