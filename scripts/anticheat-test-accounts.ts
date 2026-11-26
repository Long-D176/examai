/**
 * Tài khoản + kỳ thi thử để kiểm thử chống gian lận bằng tay (docs/ANTI_CHEAT_TEST_SCENARIOS.md).
 *   pnpm exec tsx scripts/anticheat-test-accounts.ts            # tạo/cập nhật (chạy lại bao nhiêu lần cũng được)
 *   pnpm exec tsx scripts/anticheat-test-accounts.ts --reset    # xóa mọi bài làm của 2 tài khoản thử, mở lại kỳ thi thử
 * Chỉ đụng tới 2 tài khoản sv.giamsat1/2@examai.local và kỳ thi "Kỳ thi thử chống gian lận".
 * Mật khẩu là mật khẩu demo của seed (DEMO_PASSWORD trong prisma/seed.ts), không tạo bí mật mới.
 */
import { PrismaClient } from '@prisma/client';
import argon2 from 'argon2';
import { config } from 'dotenv';

config({ quiet: true });
const prisma = new PrismaClient();
const PASSWORD = process.env.DEMO_PASSWORD ?? 'Demo123!';
const STUDENTS = [
  { email: 'sv.giamsat1@examai.local', name: 'SV Thử Giám Sát 1', code: 'GS-TEST-01' },
  { email: 'sv.giamsat2@examai.local', name: 'SV Thử Giám Sát 2', code: 'GS-TEST-02' },
];
const EXAM_TITLE = 'Kỳ thi thử chống gian lận';
const LECTURER = 'lecturer@examai.local';
const QUESTIONS = 10;

async function resetAttempts(studentIds: string[]) {
  const where = { studentId: { in: studentIds } };
  const attempts = await prisma.attempt.findMany({ where, select: { id: true } });
  const ids = attempts.map((a) => a.id);
  await prisma.$transaction([
    prisma.proctoringEvent.deleteMany({ where: { attemptId: { in: ids } } }),
    prisma.attemptAnswer.deleteMany({ where: { attemptQuestion: { attemptId: { in: ids } } } }),
    prisma.attemptOptionOrder.deleteMany({ where: { attemptQuestion: { attemptId: { in: ids } } } }),
    prisma.attemptQuestion.deleteMany({ where: { attemptId: { in: ids } } }),
    prisma.attempt.deleteMany({ where: { id: { in: ids } } }), // AttemptAnswerLog xóa theo (cascade)
  ]);
  return ids.length;
}

async function main() {
  const reset = process.argv.includes('--reset');
  const passwordHash = await argon2.hash(PASSWORD);
  const students = [];
  for (const item of STUDENTS) {
    const user = await prisma.user.upsert({
      where: { email: item.email },
      update: { status: 'ACTIVE', role: 'STUDENT' },
      create: { email: item.email, displayName: item.name, passwordHash, role: 'STUDENT' },
    });
    await prisma.studentProfile.upsert({ where: { userId: user.id }, update: {}, create: { userId: user.id, studentCode: item.code } });
    students.push(user);
  }
  const studentIds = students.map((s) => s.id);
  const lecturer = await prisma.user.findUniqueOrThrow({ where: { email: LECTURER } });

  let exam = await prisma.exam.findFirst({ where: { title: EXAM_TITLE, creatorId: lecturer.id } });
  const window = { opensAt: new Date(Date.now() - 5 * 60_000), closesAt: new Date(Date.now() + 30 * 86_400_000) };
  if (!exam) {
    // Lấy câu đã duyệt của môn có nhiều câu nhất làm bản chụp đề (như lúc công bố).
    const subject = (await prisma.question.groupBy({ by: ['subjectId'], where: { status: 'APPROVED' }, _count: true, orderBy: { _count: { subjectId: 'desc' } }, take: 1 }))[0];
    if (!subject) throw new Error('Không có câu hỏi đã duyệt để tạo kỳ thi thử');
    const questions = await prisma.question.findMany({ where: { subjectId: subject.subjectId, status: 'APPROVED' }, include: { options: { orderBy: { position: 'asc' } } }, orderBy: { createdAt: 'asc' }, take: QUESTIONS });
    exam = await prisma.exam.create({ data: {
      creatorId: lecturer.id, subjectId: subject.subjectId, title: EXAM_TITLE, type: 'CLASS_BASED', mode: 'ASYNCHRONOUS', status: 'PUBLISHED', publishedAt: new Date(),
      ...window, durationSeconds: 15 * 60, maxAttempts: 999, shuffleQuestions: true, shuffleOptions: true,
      // Cấu hình giám sát dễ quan sát khi thử: rời bài quá 3 lần thì thu bài, không thao tác 30 giây thì ghi nhận.
      proctoringLevel: 'BASIC', requireFullscreen: true, blockCopyPaste: true, maxTabSwitches: 3, autoSubmitOnLimit: true, awayThresholdSec: 15, idleThresholdSec: 30, idleNudge: true, singleDevice: true,
      questions: { create: questions.map((q, baseOrder) => ({
        originalQuestionId: q.id, originalQuestionVersion: q.version, content: q.content, explanation: q.explanation, context: q.context, difficultySnapshot: q.difficulty,
        weight: 1, baseOrder, shuffleOptions: true, source: q.source, license: q.license,
        options: { create: q.options.map((o) => ({ content: o.content, position: o.position, isCorrect: o.isCorrect })) },
      })) },
    } });
    console.log(`Đã tạo "${EXAM_TITLE}" với ${questions.length} câu`);
  } else {
    await prisma.exam.update({ where: { id: exam.id }, data: { ...window, status: 'PUBLISHED', admissionPaused: false } });
  }
  for (const id of studentIds) await prisma.examCandidate.upsert({ where: { examId_studentId: { examId: exam.id, studentId: id } }, update: { status: 'ELIGIBLE' }, create: { examId: exam.id, studentId: id } });
  if (reset) console.log(`Đã xóa ${await resetAttempts(studentIds)} bài làm của tài khoản thử`);
  console.log(JSON.stringify({ students: STUDENTS.map((s) => s.email), exam: { id: exam.id, title: EXAM_TITLE, lecturer: LECTURER } }, null, 2));
}

main().finally(() => prisma.$disconnect());
