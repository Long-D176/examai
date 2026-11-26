/**
 * Đo bước kiểm "nhiều đáp án đúng" trên file đã chấm (cột mot_dap_an_dung = 0 là câu có nhiều đáp án đúng).
 * So sánh các cách: separate (từng phương án, tuần tự), parallel (từng phương án, đồng thời), batched (một lần gọi).
 *
 *   AI_BASE_URL=http://127.0.0.1:11434/v1 AI_MODEL=qwen3:4b-instruct-2507-q4_K_M pnpm exec tsx scripts/ai-distractor-eval.ts \
 *     data/derived/eval/20261112-232518_baseline_qwen3-4b/review_50_claude.csv [separate,parallel,batched] [out.json]
 *
 * Chỉ gọi endpoint cục bộ (cùng luật như worker). Không in nội dung học liệu, chỉ in mã và số liệu.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { createProvider, readProviderConfig, type ChatProvider } from '../apps/worker/src/provider';
import {
  batchedDistractorSpec,
  buildBatchedDistractorMessages,
  buildDistractorCheckMessages,
  distractorSchema,
  loadSpec,
  parseBatchedDistractorCheck,
  parseDistractorCheck,
} from '../apps/worker/src/spec';

function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const [header, ...body] = rows.filter((r) => r.some((c) => c !== ''));
  return body.map((r) => Object.fromEntries(header.map((h, i) => [h, r[i] ?? ''])));
}

type Item = { context: string; question: string; options: string[]; answer: number; multiple: boolean };
type Verdict = { supported: string[] | null; ms: number };

async function separate(provider: ChatProvider, item: Item, parallel: boolean): Promise<Verdict> {
  const letters = loadSpec().answer_letters;
  const started = Date.now();
  const one = async (i: number) => {
    const res = await provider.chat(buildDistractorCheckMessages(item.context, item.question, item.options[i]), { schema: distractorSchema(), schemaName: 'distractor_check', temperature: 0, maxTokens: 300 });
    return { letter: letters[i], ok: parseDistractorCheck(res.content, item.context) };
  };
  const wrong = [0, 1, 2, 3].filter((i) => i !== item.answer);
  const results = parallel ? await Promise.all(wrong.map(one)) : await wrong.reduce<Promise<{ letter: string; ok: boolean | null }[]>>(async (acc, i) => [...(await acc), await one(i)], Promise.resolve([]));
  const supported = results.some((r) => r.ok === null) ? null : results.filter((r) => r.ok).map((r) => r.letter);
  return { supported, ms: Date.now() - started };
}

async function batched(provider: ChatProvider, item: Item): Promise<Verdict> {
  const letters = loadSpec().answer_letters;
  const started = Date.now();
  const res = await provider.chat(buildBatchedDistractorMessages(item.context, item.question, item.options, item.answer), { schema: batchedDistractorSpec().output_schema, schemaName: 'distractor_check_batched', temperature: 0, maxTokens: 900 });
  const wrong = letters.filter((_, i) => i !== item.answer);
  return { supported: parseBatchedDistractorCheck(res.content, item.context, wrong), ms: Date.now() - started };
}

async function main() {
  const [input, methodsArg = 'separate,parallel,batched', out] = process.argv.slice(2);
  if (!input) throw new Error('usage: ai-distractor-eval.ts <graded.csv> [methods] [out.json]');
  const rows = parseCsv(readFileSync(input, 'utf8').replace(/^FEFF/, ''));
  const items: Item[] = rows
    .filter((r) => r.mot_dap_an_dung === '0' || r.mot_dap_an_dung === '1')
    .map((r) => ({ context: r.context, question: r.question, options: [r.A, r.B, r.C, r.D], answer: 'ABCD'.indexOf(r.answer_declared.trim().toUpperCase()), multiple: r.mot_dap_an_dung === '0' }))
    .filter((it) => it.answer >= 0);
  const provider = createProvider(readProviderConfig({ ...process.env, AI_PROVIDER: 'openai_compatible' }));
  const methods = methodsArg.split(',');
  const summary: Record<string, unknown> = { model: provider.model, items: items.length, positives: items.filter((i) => i.multiple).length };
  for (const method of methods) {
    let caught = 0, falseAlarm = 0, unparsed = 0, totalMs = 0;
    for (const [index, item] of items.entries()) {
      const verdict = method === 'batched' ? await batched(provider, item) : await separate(provider, item, method === 'parallel');
      totalMs += verdict.ms;
      if (verdict.supported === null) unparsed++;
      else if (verdict.supported.length && item.multiple) caught++;
      else if (verdict.supported.length && !item.multiple) falseAlarm++;
      console.log(`${method} [${index + 1}/${items.length}] ${verdict.supported === null ? 'unparsed' : verdict.supported.join('') || '-'} label=${item.multiple ? 'multi' : 'single'} ${verdict.ms}ms`);
    }
    summary[method] = { caught, falseAlarm, unparsed, totalS: Math.round(totalMs / 100) / 10, avgMs: Math.round(totalMs / items.length) };
    console.log(JSON.stringify({ method, ...(summary[method] as object) }));
  }
  console.log(JSON.stringify(summary));
  if (out) writeFileSync(out, JSON.stringify(summary, null, 2) + '\n', 'utf8');
}

void main().catch((error) => { console.error(error); process.exit(1); });
