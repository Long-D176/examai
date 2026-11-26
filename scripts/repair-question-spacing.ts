import { PrismaClient, QuestionStatus } from '@prisma/client';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { buildVietnameseSpacingRepair } from '../apps/api/src/shared/vietnamese-spacing';

const prisma = new PrismaClient();
const apply = process.argv.includes('--apply');

async function main() {
  const questions = await prisma.question.findMany({
    include: { options: { orderBy: { position: 'asc' } } },
  });
  const corpus = questions.flatMap((question) => [
    question.content,
    question.explanation,
    question.context,
    ...question.options.map((option) => option.content),
  ]);
  const spacing = buildVietnameseSpacingRepair(corpus);
  const changes = questions.flatMap((question) => {
    const fields = [
      { field: 'content', before: question.content, after: spacing.repair(question.content) },
      {
        field: 'explanation',
        before: question.explanation,
        after: question.explanation ? spacing.repair(question.explanation) : question.explanation,
      },
      {
        field: 'context',
        before: question.context,
        after: question.context ? spacing.repair(question.context) : question.context,
      },
      ...question.options.map((option) => ({
        field: `option:${option.id}`,
        before: option.content,
        after: spacing.repair(option.content),
      })),
    ];
    const changed = fields.filter((field) => field.before !== field.after);
    return changed.length
      ? [
          {
            id: question.id,
            externalId: question.externalId,
            source: question.source,
            status: question.status,
            fields: changed,
          },
        ]
      : [];
  });

  if (apply) {
    for (const change of changes) {
      const question = questions.find((item) => item.id === change.id)!;
      await prisma.$transaction([
        prisma.question.update({
          where: { id: question.id },
          data: {
            content: spacing.repair(question.content),
            explanation: question.explanation ? spacing.repair(question.explanation) : null,
            context: question.context ? spacing.repair(question.context) : null,
            version: { increment: 1 },
            status:
              question.status === QuestionStatus.APPROVED
                ? QuestionStatus.PENDING
                : question.status,
            reviewedAt: question.status === QuestionStatus.APPROVED ? null : question.reviewedAt,
            reviewedById:
              question.status === QuestionStatus.APPROVED ? null : question.reviewedById,
          },
        }),
        ...question.options.map((option) =>
          prisma.questionOption.update({
            where: { id: option.id },
            data: { content: spacing.repair(option.content) },
          }),
        ),
      ]);
    }
  }

  const reportDirectory = path.resolve('data', 'derived');
  await mkdir(reportDirectory, { recursive: true });
  const reportPath = path.join(
    reportDirectory,
    `spacing-repair-${apply ? 'applied' : 'preview'}.json`,
  );
  await writeFile(
    reportPath,
    JSON.stringify(
      {
        applied: apply,
        generatedAt: new Date().toISOString(),
        repairedTokens: Object.fromEntries(spacing.repairs),
        changedQuestions: changes.length,
        changes,
      },
      null,
      2,
    ),
  );
  console.info({
    applied: apply,
    repairedTokens: spacing.repairs.size,
    changedQuestions: changes.length,
    reportPath,
  });
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
