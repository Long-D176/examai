import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

/** Server HTTP giả đóng vai endpoint /v1/chat/completions, chỉ dùng cho test. */
export type FakeReply = { status?: number; body?: unknown; raw?: string; delayMs?: number; headers?: Record<string, string> } | 'hang';
export type FakeResponder = (body: Record<string, unknown>, index: number) => FakeReply;

export function completion(content: string, tokens = 10) {
  return {
    choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
    usage: { prompt_tokens: tokens, completion_tokens: tokens, total_tokens: 2 * tokens },
  };
}

export function isDistractorCheck(body: Record<string, unknown>): boolean {
  const messages = body.messages as { content: string }[];
  return messages[0].content.startsWith('Bạn là người kiểm định');
}

export const NOT_SUPPORTED = completion(JSON.stringify({ dung: false, trich: '' }), 2);

export function isSelfCheck(body: Record<string, unknown>): boolean {
  const messages = body.messages as { content: string }[];
  return messages[0].content.startsWith('Bạn là người giải đề');
}

async function readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>;
}

export async function startFakeOpenAi(responder: FakeResponder): Promise<{ baseUrl: string; requests: Record<string, unknown>[]; close: () => Promise<void> }> {
  const requests: Record<string, unknown>[] = [];
  const server: Server = createServer((req, res) => {
    void readBody(req).then(async (body) => {
      requests.push(body);
      const reply = responder(body, requests.length - 1);
      if (reply === 'hang') return; // không bao giờ trả lời: mô phỏng endpoint treo
      if (reply.delayMs) await new Promise((r) => setTimeout(r, reply.delayMs));
      const text = reply.raw ?? JSON.stringify(reply.body ?? {});
      res.writeHead(reply.status ?? 200, { 'content-type': 'application/json', ...reply.headers });
      res.end(text);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${port}/v1`,
    requests,
    close: () => new Promise<void>((resolve) => { server.closeAllConnections(); server.close(() => resolve()); }),
  };
}
