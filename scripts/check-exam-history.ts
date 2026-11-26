import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { createHash } from 'node:crypto';

const prisma = new PrismaClient();
async function main() {
  const [questions, attempts] = await Promise.all([
    prisma.examQuestion.findMany({ where: { exam: { status: { in: ['PUBLISHED', 'CLOSED'] } } }, select: { id: true, examId: true, content: true, explanation: true, context: true, weight: true, options: { select: { id: true, content: true, isCorrect: true, position: true }, orderBy: { position: 'asc' } } }, orderBy: { id: 'asc' } }),
    prisma.attempt.findMany({ select: { id: true, examId: true, studentId: true, status: true, correctCount: true, score: true, rawEarnedWeight: true, totalWeight: true }, orderBy: { id: 'asc' } }),
  ]);
  const digest = createHash('sha256').update(JSON.stringify({ questions, attempts })).digest('hex');
  console.log(JSON.stringify({ snapshots: questions.length, attempts: attempts.length, sha256: digest }));
}
main().finally(() => prisma.$disconnect());
