import { PrismaClient, Prisma } from '@prisma/client';

const prisma = new PrismaClient();
const title = 'Bài kiểm tra giữa kỳ Tin học 2026';

async function main() {
  const lecturer = await prisma.user.findUniqueOrThrow({
    where: { email: 'lecturer@examai.local' },
  });
  const subject = await prisma.subject.findUniqueOrThrow({ where: { code: 'DEMO-CS' } });
  const demoClass = await prisma.class.findFirstOrThrow({
    where: { subjectId: subject.id, lecturerId: lecturer.id },
  });

  const questionSeeds = [
    [
      'real-q-002',
      'Thiết bị nào dùng để hiển thị hình ảnh từ máy tính?',
      ['Màn hình', 'Bàn phím', 'Chuột', 'Microphone'],
      0,
      'EASY',
    ],
    [
      'real-q-003',
      'Phím tắt nào dùng để sao chép nội dung đã chọn?',
      ['Ctrl + X', 'Ctrl + C', 'Ctrl + V', 'Ctrl + Z'],
      1,
      'EASY',
    ],
    [
      'real-q-004',
      'Trong bảng tính, công thức thường bắt đầu bằng ký tự nào?',
      ['#', '@', '=', '&'],
      2,
      'MEDIUM',
    ],
  ] as const;

  await prisma.question.updateMany({
    where: { subjectId: subject.id },
    data: {
      status: 'APPROVED',
      reviewedById: lecturer.id,
      reviewedAt: new Date(),
      reviewComment: 'Đã kiểm duyệt để sử dụng trong đề thi thật.',
    },
  });

  for (const [externalId, content, options, correct, difficulty] of questionSeeds) {
    await prisma.question.upsert({
      where: { source_externalId: { source: 'real-exam-demo', externalId } },
      update: { status: 'APPROVED', reviewedById: lecturer.id, reviewedAt: new Date() },
      create: {
        ownerId: lecturer.id,
        subjectId: subject.id,
        content,
        difficulty,
        status: 'APPROVED',
        source: 'real-exam-demo',
        sourceType: 'curated-demo',
        license: 'Synthetic demo only',
        externalId,
        reviewedById: lecturer.id,
        reviewedAt: new Date(),
        explanation: 'Đáp án đã được giảng viên kiểm duyệt.',
        options: {
          create: options.map((option, position) => ({
            content: option,
            position,
            isCorrect: position === correct,
          })),
        },
      },
    });
  }

  const existing = await prisma.exam.findFirst({ where: { creatorId: lecturer.id, title } });
  if (existing?.status === 'PUBLISHED') {
    console.info({
      examId: existing.id,
      status: existing.status,
      message: 'Đề thi đã tồn tại, không tạo trùng.',
    });
    return;
  }

  const questions = await prisma.question.findMany({
    where: { subjectId: subject.id, status: 'APPROVED' },
    include: { options: { orderBy: { position: 'asc' } } },
    orderBy: { createdAt: 'asc' },
    take: 4,
  });
  if (questions.length < 4)
    throw new Error(`Cần ít nhất 4 câu hỏi approved, hiện có ${questions.length}`);

  const exam =
    existing ??
    (await prisma.exam.create({
      data: {
        creatorId: lecturer.id,
        subjectId: subject.id,
        title,
        opensAt: new Date(Date.now() - 5 * 60_000),
        closesAt: new Date(Date.now() + 7 * 24 * 60 * 60_000),
        durationSeconds: 45 * 60,
        mode: 'ASYNCHRONOUS',
        shuffleQuestions: true,
        shuffleOptions: true,
      },
    }));

  await prisma.$transaction(
    async (tx) => {
      await tx.examSelection.deleteMany({ where: { examId: exam.id } });
      await tx.examAssignment.deleteMany({ where: { examId: exam.id } });
      await tx.examQuestion.deleteMany({ where: { examId: exam.id } });
      await tx.examSelection.createMany({
        data: questions.map((question, baseOrder) => ({
          examId: exam.id,
          questionId: question.id,
          baseOrder,
          weight: new Prisma.Decimal(1),
        })),
      });
      await tx.examAssignment.create({ data: { examId: exam.id, classId: demoClass.id } });
      for (const [baseOrder, question] of questions.entries()) {
        await tx.examQuestion.create({
          data: {
            examId: exam.id,
            originalQuestionId: question.id,
            originalQuestionVersion: question.version,
            content: question.content,
            explanation: question.explanation,
            difficultySnapshot: question.difficulty,
            weight: new Prisma.Decimal(1),
            baseOrder,
            shuffleOptions: true,
            source: question.source,
            license: question.license,
            options: {
              create: question.options.map((option) => ({
                content: option.content,
                position: option.position,
                isCorrect: option.isCorrect,
              })),
            },
          },
        });
      }
      await tx.exam.update({
        where: { id: exam.id },
        data: { status: 'PUBLISHED', publishedAt: new Date() },
      });
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
  );

  console.info({
    examId: exam.id,
    title,
    status: 'PUBLISHED',
    questions: questions.length,
    classId: demoClass.id,
    opensAt: exam.opensAt,
    closesAt: exam.closesAt,
  });
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
