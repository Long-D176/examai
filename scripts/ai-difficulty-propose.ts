/**
 * Đề xuất độ khó (EASY/MEDIUM/HARD) cho câu hỏi bằng model cục bộ. Chỉ đọc file CSV đầu vào, không đọc/ghi database.
 * Kết quả là ĐỀ XUẤT cho người duyệt: không tự gán độ khó cho câu nào.
 *
 *   AI_BASE_URL=http://127.0.0.1:11434/v1 AI_MODEL=qwen3:4b-instruct-2507-q4_K_M pnpm exec tsx scripts/ai-difficulty-propose.ts \
 *     data/derived/audit/bank_pending_20261113.csv data/derived/audit/difficulty_20261113.csv [--only-flagged] [--limit N]
 *
 * Đầu vào cần các cột: question_id, external_id, question, A, B, C, D, answer_declared (cột flags tuỳ chọn).
 * Chạy lại sẽ bỏ qua các câu đã có trong file kết quả. Chỉ gọi endpoint cục bộ (cùng luật chặn URL ngoài như worker).
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { buildDifficultyMessages, difficultySchema, parseDifficulty } from '../apps/worker/src/difficulty';
import { createProvider, readProviderConfig } from '../apps/worker/src/provider';

const BOM = String.fromCharCode(0xfeff);
const csvCell = (value: unknown) => `"${String(value ?? '').replace(/"/g, '""')}"`;
export function parseCsv(text: string): Record<string, string>[] {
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

async function main() {
  const args = process.argv.slice(2);
  const [input, out] = args;
  if (!input || !out) throw new Error('usage: ai-difficulty-propose.ts <questions.csv> <out.csv> [--only-flagged] [--limit N]');
  const limit = args.includes('--limit') ? Number(args[args.indexOf('--limit') + 1]) : undefined;
  let rows = parseCsv(readFileSync(input, 'utf8').replace(new RegExp('^' + BOM), ''));
  if (args.includes('--only-flagged')) rows = rows.filter((row) => row.flags?.trim());
  if (limit) rows = rows.slice(0, limit);
  const provider = createProvider(readProviderConfig({ ...process.env, AI_PROVIDER: 'openai_compatible' }));

  mkdirSync(dirname(out), { recursive: true });
  const done = new Set<string>();
  if (existsSync(out)) for (const row of parseCsv(readFileSync(out, 'utf8').replace(new RegExp('^' + BOM), ''))) done.add(row.question_id);
  else writeFileSync(out, BOM + ['question_id', 'external_id', 'proposed_difficulty', 'reason', 'reviewer_decision'].map(csvCell).join(',') + '\r\n', 'utf8');

  const stats = { rows: rows.length, alreadyDone: 0, proposed: 0, unparsed: 0, providerErrors: 0, counts: { EASY: 0, MEDIUM: 0, HARD: 0 } };
  for (const [index, row] of rows.entries()) {
    if (done.has(row.question_id)) { stats.alreadyDone++; continue; }
    try {
      const res = await provider.chat(buildDifficultyMessages(row.question, [row.A, row.B, row.C, row.D], row.answer_declared), { schema: difficultySchema, schemaName: 'difficulty', temperature: 0, maxTokens: 120 });
      const parsed = parseDifficulty(res.content);
      if (!parsed) { stats.unparsed++; console.log(`[${index + 1}/${rows.length}] unparsed`); continue; }
      stats.proposed++;
      stats.counts[parsed.difficulty]++;
      appendFileSync(out, [row.question_id, row.external_id, parsed.difficulty, parsed.reason, ''].map(csvCell).join(',') + '\r\n', 'utf8');
      // Chỉ in mức độ khó, không in nội dung câu hỏi.
      if ((index + 1) % 25 === 0) console.log(`[${index + 1}/${rows.length}] ${parsed.difficulty}`);
    } catch (error) {
      stats.providerErrors++;
      console.log(`[${index + 1}/${rows.length}] provider_error ${(error as { code?: string }).code ?? 'unknown'}`);
    }
  }
  writeFileSync(out.replace(/\.csv$/, '.summary.json'), JSON.stringify({ ...stats, model: provider.model, finishedAt: new Date().toISOString() }, null, 2) + '\n', 'utf8');
  console.log(JSON.stringify(stats));
}

if (require.main === module) void main().catch((error) => { console.error(error); process.exit(1); });
