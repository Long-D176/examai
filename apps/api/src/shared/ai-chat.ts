import { isIP } from 'node:net';

// A process-wide semaphore also bounds overlapping HTTP batches, not only one loop.
let active = 0;
const waiting: (() => void)[] = [];
export async function withAiSlot<T>(run: () => Promise<T>): Promise<T> {
  if (active >= 2) await new Promise<void>((resolve) => waiting.push(resolve));
  else active++;
  try {
    return await run();
  } finally {
    const next = waiting.shift();
    if (next) next();
    else active--;
  }
}

export function allowedChatUrl(env = process.env) {
  try {
    const url = new URL(env.AI_BASE_URL ?? '');
    const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    const local = new Set([
      'localhost',
      '127.0.0.1',
      '::1',
      'host.docker.internal',
      'ollama',
      'llm',
      ...(env.AI_LOCAL_HOSTS ?? '').split(',').map((s) => s.trim().toLowerCase()),
    ]);
    if (
      !['http:', 'https:'].includes(url.protocol) ||
      url.username ||
      url.password ||
      (!local.has(host) &&
        !(isIP(host) === 4 && host.startsWith('127.')) &&
        env.AI_ALLOW_REMOTE !== 'true')
    )
      return undefined;
    return `${url.href.replace(/\/+$/, '')}/chat/completions`;
  } catch {
    return undefined;
  }
}

/** No logging of prompts, provider responses, keys or transport errors. */
export async function aiChat(
  messages: { role: string; content: string }[],
  schema: object,
  env = process.env,
  request: typeof fetch = fetch,
) {
  const url = allowedChatUrl(env);
  const model = env.AI_MODEL;
  if (env.AI_PROVIDER !== 'openai_compatible' || !url || !model) return undefined;
  return withAiSlot(async () => {
    try {
      const response = await request(url, {
        method: 'POST',
        redirect: 'manual',
        signal: AbortSignal.timeout(15000),
        headers: {
          'content-type': 'application/json',
          ...(env.AI_API_KEY ? { authorization: `Bearer ${env.AI_API_KEY}` } : {}),
        },
        body: JSON.stringify({
          model,
          messages,
          temperature: 0,
          max_tokens: 256,
          response_format: {
            type: 'json_schema',
            json_schema: { name: 'suggestion', strict: true, schema },
          },
        }),
      });
      if (!response.ok) {
        await response.body?.cancel();
        return undefined;
      }
      const body = (await response.json()) as { choices?: { message?: { content?: string } }[] };
      const content = body.choices?.[0]?.message?.content;
      return typeof content === 'string' ? { content, model } : undefined;
    } catch {
      return undefined;
    }
  });
}
