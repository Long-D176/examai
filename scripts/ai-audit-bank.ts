/**
 * Rà soát ngân hàng câu hỏi bằng model cục bộ — CHỈ ĐỌC database, không sửa câu hỏi nào.
 *
 * Với mỗi câu (mặc định trạng thái PENDING, có context):
 *   1. Tự kiểm: model chọn đáp án khi không biết đáp án đã khai → khác đáp án khai = nghi sai đáp án / mơ hồ.
 *   2. Kiểm từng phương án sai: model khẳng định phương án sai cũng đúng, kèm câu trích có thật → nghi nhiều đáp án.
 * Kết quả là tín hiệu để người duyệt xem trước, KHÔNG phải kết luận.
 *
 *   AI_BASE_URL=http://127.0.0.1:11434/v1 AI_MODEL=qwen3:4b-instruct-2507-q4_K_M \
 *   DATABASE_URL=... pnpm exec tsx scripts/ai-audit-bank.ts data/derived/audit/<tên>.csv [--status PENDING] [--limit N]
 *
 * Ghi nối tiếp; chạy lại cùng file sẽ bỏ qua câu đã rà. Chỉ gọi endpoint cục bộ (cùng luật chặn URL ngoài với worker).
 */
import { PrismaClient, type QuestionStatus } from '@prisma/client';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { createProvider, readProviderConfig } from '../apps/worker/src/provider';
import { buildDistractorCheckMessages, buildSelfCheckMessages, distractorSchema, evidenceFound, loadSpec, parseDistractorCheck, parseSelfCheck } from '../apps/worker/src/spec';

const BOM = String.fromCharCode(0xfeff);
const csvCell = (value: unknown) => `"${String(value ?? '').replace(/"/g, '""')}"`;
const HEADER = ['question_id', 'external_id', 'source', 'flags', 'answer_declared', 'self_check_answer', 'self_check_evidence_in_doc', 'distractors_supported', 'question', 'A', 'B', 'C', 'D', 'context', 'reviewer_decision'];

async function main() {
  const args = process.argv.slice(2);
  const out = args[0];
  if (!out) throw new Error('usage: ai-audit-bank.ts <out.csv> [--status PENDING] [--limit N]');
  const status = (args[args.indexOf('--status') + 1] && args.includes('--status') ? args[args.indexOf('--status') + 1] : 'PENDING') as QuestionStatus;
  const limit = args.includes('--limit') ? Number(args[args.indexOf('--limit') + 1]) : undefined;
  const provider = createProvider(readProviderConfig({ ...process.env, AI_PROVIDER: 'openai_compatible' }));
  const letters = loadSpec().answer_letters;
  const prisma = new PrismaClient();

  mkdirSync(dirname(out), { recursive: true });
  const done = new Set<string>();
  if (existsSync(out)) for (const line of readFileSync(out, 'utf8').split(/\r?\n/).slice(1)) { const id = line.match(/^"([0-9a-f-]{36})"/)?.[1]; if (id) done.add(id); }
  else writeFileSync(out, BOM + HEADER.map(csvCell).join(',') + '\r\n', 'utf8');

  try {
    const questions = await prisma.question.findMany({
      where: { status, NOT: { context: null } },
      select: { id: true, externalId: true, source: true, content: true, context: true, options: { select: { content: true, position: true, isCorrect: true }, orderBy: { position: 'asc' } } },
      orderBy: { createdAt: 'asc' },
      take: limit,
    });
    const usable = questions.filter((q) => q.context?.trim() && q.options.length === 4 && q.options.filter((o) => o.isCorrect).length === 1);
    const stats = { selected: questions.length, skippedInvalidShape: questions.length - usable.length, alreadyDone: 0, audited: 0, flagged: 0, wrongKeySuspect: 0, multipleSuspect: 0, providerErrors: 0 };
    for (const [index, q] of usable.entries()) {
      if (done.has(q.id)) { stats.alreadyDone++; continue; }
      const options = q.options.map((o) => o.content);
      const declared = q.options.findIndex((o) => o.isCorrect);
      const context = q.context ?? '';
      try {
        const sc = parseSelfCheck((await provider.chat(buildSelfCheckMessages(context, q.content, options), { schema: loadSpec().self_check.output_schema, schemaName: 'self_check', temperature: 0, maxTokens: 400 })).content);
        const supported: string[] = [];
        for (const [i, option] of options.entries()) {
          if (i === declared) continue;
          const res = await provider.chat(buildDistractorCheckMessages(context, q.content, option), { schema: distractorSchema(), schemaName: 'distractor_check', temperature: 0, maxTokens: 300 });
          if (parseDistractorCheck(res.content, context)) supported.push(letters[i]);
        }
        const flags: string[] = [];
        if (sc.answer && sc.answer !== letters[declared]) flags.push('self_check_mismatch');
        if (supported.length) flags.push('multiple_correct');
        stats.audited++;
        if (flags.length) stats.flagged++;
        if (flags.includes('self_check_mismatch')) stats.wrongKeySuspect++;
        if (flags.includes('multiple_correct')) stats.multipleSuspect++;
        appendFileSync(out, [q.id, q.externalId, q.source, flags.join(' '), letters[declared], sc.answer ?? '', sc.answer ? (evidenceFound(sc.evidence, context) ? 'có' : 'không') : '', supported.join(','), q.content, ...options, context, ''].map(csvCell).join(',') + '\r\n', 'utf8');
        console.log(`[${index + 1}/${usable.length}] ${flags.join(' ') || 'ok'}`);
      } catch (error) {
        stats.providerErrors++;
        console.log(`[${index + 1}/${usable.length}] provider_error ${(error as { code?: string }).code ?? 'unknown'}`);
      }
    }
    writeFileSync(out.replace(/\.csv$/, '.summary.json'), JSON.stringify({ ...stats, status, model: provider.model, finishedAt: new Date().toISOString() }, null, 2) + '\n', 'utf8');
    console.log(JSON.stringify(stats));
  } finally {
    await prisma.$disconnect();
  }
}

void main().catch((error) => { console.error(error); process.exit(1); });
