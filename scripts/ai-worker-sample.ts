/**
 * Chạy đúng logic sinh câu của worker (thử lại, kiểm cấu trúc, tự kiểm, kiểm phương án sai, xáo phương án)
 * trên các context của một file chấm, rồi xuất CSV cùng định dạng để người chấm so sánh trước/sau.
 *
 *   AI_BASE_URL=http://127.0.0.1:11434/v1 AI_MODEL=qwen3:4b pnpm exec tsx scripts/ai-worker-sample.ts \
 *     data/derived/eval/<run>/review_50.csv data/derived/eval/<out-dir>
 *
 * Chỉ gọi endpoint cục bộ (cùng luật chặn URL ngoài như worker). Không ghi vào database.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { generateForWindow, shuffleOptions } from '../apps/worker/src/generate';
import { createProvider, readProviderConfig } from '../apps/worker/src/provider';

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

const BOM = String.fromCharCode(0xfeff);
const csvCell = (value: unknown) => `"${String(value ?? '').replace(/"/g, '""')}"`;

async function main() {
  const [input, outDir] = process.argv.slice(2);
  if (!input || !outDir) throw new Error('usage: ai-worker-sample.ts <review.csv> <out-dir>');
  const rows = parseCsv(readFileSync(input, 'utf8').replace(new RegExp('^' + BOM), ''));
  const config = readProviderConfig({ ...process.env, AI_PROVIDER: 'openai_compatible' });
  const provider = createProvider(config);
  const header = ['external_id', 'context', 'question', 'A', 'B', 'C', 'D', 'answer_declared', 'explanation', 'validation_errors', 'attempts', 'failures', 'latency_s',
    'dung_kien_thuc', 'mot_dap_an_dung', 'dung_do_kho', 'can_sua', 'ghi_chu'];
  const lines = [header.map(csvCell).join(',')];
  const enhancedReview = process.env.AI_ENHANCED_REVIEW === 'true';
  const stats = { enhancedReview, items: 0, valid: 0, withErrors: 0, missing: 0, attempts: 0, failures: {} as Record<string, number>, latencyMs: [] as number[] };
  for (const [index, row] of rows.entries()) {
    const outcome = await generateForWindow(provider, { text: row.context, sources: [] }, { maxAttempts: 3, existing: [], enhancedReview });
    stats.items++;
    stats.attempts += outcome.attempts;
    stats.latencyMs.push(outcome.latencyMs);
    for (const f of outcome.failures) stats.failures[f] = (stats.failures[f] ?? 0) + 1;
    if (!outcome.payload) { stats.missing++; console.log(`[${index + 1}/${rows.length}] no candidate`); continue; }
    const payload = outcome.validationErrors.length ? outcome.payload : shuffleOptions(outcome.payload, `${row.external_id}:0`).payload;
    if (outcome.validationErrors.length) stats.withErrors++; else stats.valid++;
    lines.push([row.external_id, row.context, payload.question, ...payload.options, 'ABCD'[payload.answer], payload.explanation,
      outcome.validationErrors.join(' '), outcome.attempts, outcome.failures.join(' '), (outcome.latencyMs / 1000).toFixed(1), '', '', 'NA', '', ''].map(csvCell).join(','));
    // Chỉ in mã trạng thái, không in nội dung học liệu.
    console.log(`[${index + 1}/${rows.length}] ${outcome.validationErrors.join(' ') || 'ok'} attempts=${outcome.attempts} ${(outcome.latencyMs / 1000).toFixed(1)}s`);
  }
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, 'worker_review.csv'), BOM + lines.join('\r\n') + '\r\n', 'utf8');
  const sorted = [...stats.latencyMs].sort((a, b) => a - b);
  const summary = { ...stats, latencyMs: undefined, medianLatencyS: sorted[Math.floor(sorted.length / 2)] / 1000, p95LatencyS: sorted[Math.floor(0.95 * (sorted.length - 1))] / 1000, model: config.model };
  writeFileSync(join(outDir, 'worker_summary.json'), JSON.stringify(summary, null, 2) + '\n', 'utf8');
  console.log(JSON.stringify(summary));
}

void main().catch((error) => { console.error(error); process.exit(1); });
