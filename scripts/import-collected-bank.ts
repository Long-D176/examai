import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { PrismaClient, Prisma } from '@prisma/client';
import { buildVietnameseSpacingRepair } from '../apps/api/src/shared/vietnamese-spacing';

type RawRow = {
  id?: string;
  subject?: string;
  question?: string;
  options?: unknown;
  correct_answer?: number;
  explanation?: string;
  difficulty?: string;
  bloom_level?: string;
  source?: string;
  source_type?: string;
  license?: string;
  context?: string;
};

const prisma = new PrismaClient();
const inputPath = 'data/mcq_unified.json';

function normalizeDifficulty(value: unknown) {
  const key = String(value ?? 'UNKNOWN').toUpperCase();
  return ['EASY', 'MEDIUM', 'HARD', 'UNKNOWN'].includes(key)
    ? (key as 'EASY' | 'MEDIUM' | 'HARD' | 'UNKNOWN')
    : 'UNKNOWN';
}

async function main() {
  const lecturer = await prisma.user.findUniqueOrThrow({
    where: { email: 'lecturer@examai.local' },
  });
  const buffer = await readFile(inputPath);
  const inputHash = createHash('sha256').update(buffer).digest('hex');
  const existingBatch = await prisma.importBatch.findFirst({
    where: { ownerId: lecturer.id, inputHash, status: 'COMMITTED' },
  });
  if (existingBatch) {
    console.info({
      batchId: existingBatch.id,
      status: 'COMMITTED',
      message: 'Dữ liệu đã được import trước đó.',
    });
    return;
  }
  const rows = JSON.parse(buffer.toString('utf8')) as RawRow[];
  const spacing = buildVietnameseSpacingRepair(
    rows.flatMap((row) => [
      row.question,
      ...(Array.isArray(row.options) ? row.options : []),
      row.explanation,
      row.context,
    ]),
  );
  const errors: { rowNumber: number; code: string; message: string }[] = [];
  const valid: (RawRow & {
    options: string[];
    subjectName: string;
    answer: number;
    source: string;
    externalId: string;
  })[] = [];
  rows.forEach((row, index) => {
    const question = spacing.repair(String(row.question ?? '')).trim();
    const options = Array.isArray(row.options)
      ? row.options.map((option) => spacing.repair(String(option ?? '')).trim())
      : [];
    const answer = Number(row.correct_answer);
    if (!question) {
      errors.push({
        rowNumber: index + 1,
        code: 'empty_question',
        message: 'Nội dung câu hỏi trống',
      });
      return;
    }
    if (
      options.length !== 4 ||
      options.some((option) => !option) ||
      new Set(options.map((option) => option.normalize('NFC').toLocaleLowerCase('vi'))).size !== 4
    ) {
      errors.push({
        rowNumber: index + 1,
        code: 'invalid_options',
        message: 'Phải có đúng 4 phương án không trùng nhau',
      });
      return;
    }
    if (!Number.isInteger(answer) || answer < 0 || answer > 3) {
      errors.push({
        rowNumber: index + 1,
        code: 'invalid_answer',
        message: 'Đáp án phải từ 0 đến 3',
      });
      return;
    }
    valid.push({
      ...row,
      question,
      explanation: spacing.repair(String(row.explanation ?? '')).trim(),
      context: spacing.repair(String(row.context ?? '')).trim(),
      options,
      answer,
      subjectName: String(row.subject ?? 'Chưa phân loại').trim() || 'Chưa phân loại',
      source: String(row.source ?? 'collected').trim(),
      externalId: String(row.id ?? '').trim(),
    });
  });

  const subjectIds = new Map<string, string>();
  for (const subjectName of [...new Set(valid.map((row) => row.subjectName))]) {
    const code = `COLLECTED-${subjectName
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 32)}`;
    const subject = await prisma.subject.upsert({
      where: { code },
      update: { name: subjectName },
      create: { code, name: subjectName },
    });
    subjectIds.set(subjectName, subject.id);
  }

  let imported = 0;
  let skipped = 0;
  const payload = valid.map((row) => ({
    ...row,
    options: row.options.map((content, position) => ({
      content,
      isCorrect: position === row.answer,
    })),
  }));
  const batch = await prisma.importBatch.create({
    data: {
      ownerId: lecturer.id,
      inputHash,
      filePath: `workspace://${inputPath}`,
      totalCount: rows.length,
      validCount: valid.length,
      errorCount: errors.length,
      payload: payload as unknown as Prisma.InputJsonValue,
      errors: { create: errors },
    },
  });
  for (const row of valid) {
    if (
      row.externalId &&
      (await prisma.question.findFirst({
        where: { source: row.source, externalId: row.externalId },
      }))
    ) {
      skipped++;
      continue;
    }
    const subjectId = subjectIds.get(row.subjectName)!;
    await prisma.question.create({
      data: {
        ownerId: lecturer.id,
        subjectId,
        content: row.question!.trim(),
        explanation: String(row.explanation ?? '').trim() || null,
        context: String(row.context ?? '').trim() || null,
        difficulty: normalizeDifficulty(row.difficulty),
        bloomLevel: String(row.bloom_level ?? '').trim() || null,
        source: row.source,
        sourceType: String(row.source_type ?? '').trim() || null,
        license: String(row.license ?? '').trim() || null,
        externalId: row.externalId || null,
        status: 'PENDING',
        options: {
          create: row.options.map((content, position) => ({
            content,
            position,
            isCorrect: position === row.answer,
          })),
        },
      },
    });
    imported++;
  }
  await prisma.importBatch.update({
    where: { id: batch.id },
    data: { status: 'COMMITTED', committedAt: new Date() },
  });
  console.info({
    batchId: batch.id,
    total: rows.length,
    valid: valid.length,
    invalid: errors.length,
    imported,
    skipped,
    status: 'COMMITTED',
  });
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
