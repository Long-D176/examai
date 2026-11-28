import type { ContextWindow } from './chunks';
import { isLocalUrl, localHosts, type ChatProvider } from './provider';
import { batchSchema, buildBatchMessages, extractJsonObject, type PromptInput } from './spec';

export function generationMode(env: NodeJS.ProcessEnv): 'batch' | 'single' {
  const mode = env.AI_GENERATION_MODE?.trim().toLowerCase();
  if (mode === 'batch' || mode === 'single') return mode;
  return isLocalUrl(env.AI_BASE_URL ?? '', localHosts(env)) ? 'single' : 'batch';
}
export function batchSize(value?: string) {
  const n = Number(value ?? 5);
  return Number.isFinite(n) && n >= 1 ? Math.min(10, Math.floor(n)) : 5;
}
/** Các nhóm chạy song song; trong một nhóm mọi lô và slot luôn chạy tuần tự. */
export function windowGroups(slots: number[], windows: ContextWindow[]): number[][] {
  const groups = new Map<string, number[]>();
  for (const slot of slots) {
    const key = JSON.stringify(windows[slot]);
    const group = groups.get(key) ?? [];
    group.push(slot);
    groups.set(key, group);
  }
  return [...groups.values()];
}
export async function generateBatch(provider: ChatProvider, input: PromptInput, count: number, signal: AbortSignal) {
  const result = await provider.chat(buildBatchMessages(input, count), { schema: batchSchema(count), schemaName: 'mcq_batch', maxTokens: 1024 * count, temperature: 0.7, signal });
  let questions: unknown[] = [];
  try {
    const data = extractJsonObject(result.content) as { questions?: unknown[] };
    if (Array.isArray(data?.questions)) questions = data.questions.slice(0, count);
  } catch { /* JSON hỏng: từng slot quay về đường single. */ }
  return { result, items: Array.from({ length: count }, (_, i) => ({ ...result, content: JSON.stringify(questions[i] ?? null), modelCalls: 0, promptTokens: 0, completionTokens: 0, latencyMs: 0 })) };
}
