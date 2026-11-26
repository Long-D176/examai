/**
 * Đo thời gian sinh câu đầu-cuối bằng đúng logic worker (generateForWindow + runSlots) trên các context của file CSV.
 *
 *   AI_BASE_URL=http://127.0.0.1:11434/v1 AI_MODEL=qwen3:4b-instruct-2507-q4_K_M pnpm exec tsx scripts/ai-speed-bench.ts \
 *     data/derived/eval/20261113-holdout/holdout_50.csv 12 separate:1,separate:2,batched:1 [out.json]
 *
 * Mỗi cấu hình là <distractorCheck>:<slotConcurrency>. Chỉ gọi endpoint cục bộ, không ghi DB, không in nội dung.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { generateForWindow } from '../apps/worker/src/generate';
import { createProvider, readProviderConfig, type ChatProvider } from '../apps/worker/src/provider';
import { runSlots } from '../apps/worker/src/slot-pool';

function contexts(csv: string): string[] {
  // Đủ dùng cho file xuất bởi pipeline: lấy cột "context" bằng bộ tách CSV có ngoặc kép.
  const rows: string[][] = []; let row: string[] = []; let cell = ''; let q = false;
  for (let i = 0; i < csv.length; i++) {
    const ch = csv[i];
    if (q) { if (ch === '"' && csv[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') q = false; else cell += ch; }
    else if (ch === '"') q = true; else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && csv[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const [header, ...body] = rows.filter((r) => r.some(Boolean));
  const col = header.indexOf('context');
  return body.map((r) => r[col]).filter((c) => c && c.length > 40);
}

async function main() {
  const [input, nArg = '12', configsArg = 'separate:1,separate:2,batched:1', out] = process.argv.slice(2);
  if (!input) throw new Error('usage: ai-speed-bench.ts <csv> [n] [mode:concurrency,...] [out.json]');
  const ctx = contexts(readFileSync(input, 'utf8').replace(/^FEFF/, '')).slice(0, Number(nArg));
  const inner = createProvider(readProviderConfig({ ...process.env, AI_PROVIDER: 'openai_compatible' }));
  // Thời gian và token theo loại lời gọi (mcq / self_check / distractor_check...) để biết thời gian đi đâu.
  const phases: Record<string, { calls: number; ms: number; completionTokens: number; promptTokens: number }> = {};
  const provider: ChatProvider = { name: inner.name, model: inner.model, chat: async (messages, opts) => {
    const r = await inner.chat(messages, opts);
    const k = opts?.schemaName ?? 'other';
    const ph = (phases[k] ??= { calls: 0, ms: 0, completionTokens: 0, promptTokens: 0 });
    ph.calls++; ph.ms += r.latencyMs; ph.completionTokens += r.completionTokens; ph.promptTokens += r.promptTokens;
    return r;
  } };
  const results: Record<string, unknown>[] = [];
  for (const config of configsArg.split(',')) {
    const [mode, conc] = config.split(':');
    const existing: [string, string][] = [];
    let valid = 0, stored = 0, modelCalls = 0;
    const failures: Record<string, number> = {};
    const started = Date.now();
    await runSlots(ctx.map((_, i) => i), Number(conc), new AbortController().signal, async (slot, signal) => {
      const o = await generateForWindow(provider, { text: ctx[slot], sources: [] }, { maxAttempts: 3, existing, distractorCheck: mode, signal });
      modelCalls += o.modelCalls;
      for (const f of o.failures) failures[f] = (failures[f] ?? 0) + 1;
      if (o.payload) { stored++; if (!o.validationErrors.length) valid++; }
      if (o.validationErrors.length && o.payload) existing.push([o.payload.question, o.payload.options[o.payload.answer]]);
    });
    const wallS = (Date.now() - started) / 1000;
    const r = { config, questions: ctx.length, wallS, sPerQuestion: Math.round((wallS / ctx.length) * 10) / 10, valid, stored, modelCalls, failures, phases: structuredClone(phases) };
    for (const k of Object.keys(phases)) delete phases[k];
    console.log(JSON.stringify(r));
    results.push(r);
  }
  if (out) writeFileSync(out, JSON.stringify({ model: provider.model, results }, null, 2) + '\n', 'utf8');
}

void main().catch((error) => { console.error(error); process.exit(1); });
