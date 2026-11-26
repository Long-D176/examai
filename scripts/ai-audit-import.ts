/**
 * Nhập kết quả rà soát (CSV của scripts/ai-audit-bank.ts) vào cột Question.aiAudit để ngân hàng câu hỏi hiển thị
 * cảnh báo AI_ANSWER_MISMATCH / AI_MULTIPLE_CORRECT. Chỉ ghi cột aiAudit — không đổi nội dung, đáp án, trạng thái
 * hay updatedAt của câu hỏi. Mặc định chạy thử; thêm --apply để ghi.
 *
 *   DATABASE_URL=... pnpm exec tsx scripts/ai-audit-import.ts data/derived/audit/<file>.csv [--apply]
 *
 * Dấu vân tay được tính từ nội dung câu TẠI LÚC RÀ (trong CSV); câu bị sửa sau đó sẽ không hiện cờ cũ.
 */
import { Prisma, PrismaClient } from '@prisma/client';
import { readFileSync } from 'node:fs';
import { questionFingerprint, type AiAudit } from '../apps/api/src/modules/questions/question-quality';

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

export function auditFromRow(row: Record<string, string>, model: string, auditedAt: string): AiAudit {
  const letters = ['A', 'B', 'C', 'D'];
  return {
    flags: row.flags.split(/\s+/).filter(Boolean),
    selfCheckAnswer: row.self_check_answer || null,
    distractorsSupported: row.distractors_supported.split(',').filter(Boolean),
    model,
    auditedAt,
    fingerprint: questionFingerprint({ content: row.question, context: row.context, options: letters.map((l) => ({ content: row[l], isCorrect: l === row.answer_declared })) }),
    fingerprintVersion: 2,
  };
}

async function main() {
  const [file] = process.argv.slice(2);
  const apply = process.argv.includes('--apply');
  if (!file) throw new Error('usage: ai-audit-import.ts <audit.csv> [--apply]');
  const rows = parseCsv(readFileSync(file, 'utf8').replace(new RegExp('^' + String.fromCharCode(0xfeff)), ''));
  let summary: { model?: string; finishedAt?: string } = {};
  try { summary = JSON.parse(readFileSync(file.replace(/\.csv$/, '.summary.json'), 'utf8')); } catch { /* không có tóm tắt */ }
  const prisma = new PrismaClient();
  const stats = { rows: rows.length, flagged: 0, missing: 0, changedSinceAudit: 0, written: 0, apply };
  try {
    for (const row of rows) {
      const audit = auditFromRow(row, summary.model ?? 'unknown', summary.finishedAt ?? new Date().toISOString());
      if (audit.flags.length) stats.flagged++;
      // Khoá dòng câu hỏi, so dấu vân tay và ghi trong cùng giao dịch: sửa câu (luôn cập nhật dòng Question,
      // tăng version) không thể chen vào giữa lúc kiểm và lúc ghi.
      const outcome = await prisma.$transaction(async (tx) => {
        const locked = await tx.$queryRaw<{ id: string }[]>`SELECT "id" FROM "Question" WHERE "id" = ${row.question_id}::uuid FOR UPDATE`;
        if (!locked.length) return 'missing' as const;
        const current = await tx.question.findUniqueOrThrow({ where: { id: row.question_id }, select: { content: true, context: true, options: { select: { content: true, isCorrect: true }, orderBy: { position: 'asc' } } } });
        // Câu (hoặc tài liệu đi kèm) đã sửa sau lần rà: không ghi, để không đè kết quả rà mới hơn bằng CSV cũ.
        if (questionFingerprint(current) !== audit.fingerprint) return 'changed' as const;
        if (!apply) return 'dry' as const;
        // SQL thô: không chạm @updatedAt để thứ tự "mới nhất" của ngân hàng không đổi.
        await tx.$executeRaw`UPDATE "Question" SET "aiAudit" = ${JSON.stringify(audit)}::jsonb WHERE "id" = ${row.question_id}::uuid`;
        return 'written' as const;
      });
      if (outcome === 'missing') stats.missing++;
      else if (outcome === 'changed') stats.changedSinceAudit++;
      else if (outcome === 'written') stats.written++;
    }
  } finally {
    await prisma.$disconnect();
  }
  console.log(JSON.stringify(stats));
}

if (require.main === module) void main().catch((error: unknown) => { console.error(error instanceof Prisma.PrismaClientKnownRequestError ? error.code : error); process.exit(1); });
