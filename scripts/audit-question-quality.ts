import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { writeFile } from 'node:fs/promises';
import { assessQuestionQuality } from '../apps/api/src/modules/questions/question-quality';

const prisma = new PrismaClient();
const format = process.argv.includes('--csv') ? 'csv' : 'json';
const output = process.argv.find((arg) => arg.startsWith('--output='))?.slice('--output='.length) ?? `question-quality-audit.${format}`;

async function main() {
  const report: { questionId: string; subject: string; status: string; source: string; severity: string; code: string; reason: string }[] = [];
  let cursor: string | undefined;
  while (true) {
    const batch = await prisma.question.findMany({ take: 500, ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}), orderBy: { id: 'asc' }, include: { options: true, subject: { select: { code: true, name: true } } } });
    if (!batch.length) break;
    for (const question of batch) for (const issue of assessQuestionQuality(question)) report.push({ questionId: question.id, subject: `${question.subject.code} ${question.subject.name}`, status: question.status, source: question.source, severity: issue.severity, code: issue.code, reason: issue.message });
    cursor = batch.at(-1)!.id;
  }
  const quote = (value: string) => `"${value.replaceAll('"', '""')}"`;
  const content = format === 'csv'
    ? ['questionId,subject,status,source,severity,code,reason', ...report.map((row) => Object.values(row).map(quote).join(','))].join('\n')
    : JSON.stringify({ generatedAt: new Date().toISOString(), issues: report }, null, 2);
  await writeFile(output, content, 'utf8');
  console.log(`Audit chỉ đọc: ${report.length} dấu hiệu; báo cáo ${output}`);
}

main().finally(() => prisma.$disconnect());
