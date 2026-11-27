import { PrismaClient } from '@prisma/client';
import { hash } from 'argon2';
import { fixedSemesters } from './fixed-semesters';
import { encryptSecret } from '../apps/api/src/modules/owner/totp';

if (process.env.NODE_ENV === 'production' && process.env.ALLOW_DEMO_SEED !== 'true') {
  throw new Error('Cấm seed demo trên production; chỉ cho phép khi ALLOW_DEMO_SEED=true');
}
const prisma = new PrismaClient();

async function main() {
  const passwordHash = await hash('Demo123!');
  if (process.env.NODE_ENV !== 'production' && process.env.OWNER_TOTP_KEY) {
    // Bỏ qua Admin demo khi chưa có OWNER_TOTP_KEY để seed dev vẫn chạy. Synthetic demo enrollment only. Encryption key must be supplied explicitly by the operator.
    const owner = await prisma.user.upsert({ where: { email: 'owner@examai.local' }, update: {}, create: {
      email: 'owner@examai.local', displayName: 'Admin Demo', role: 'OWNER', passwordHash,
    } });
    await prisma.ownerTotp.upsert({ where: { userId: owner.id }, update: {}, create: {
      userId: owner.id, secretEnc: encryptSecret('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'),
    } });
  }
  const admin = await prisma.user.upsert({
    where: { email: 'admin@examai.local' },
    update: {},
    create: {
      email: 'admin@examai.local',
      displayName: 'Quản trị Demo',
      passwordHash,
      role: 'TECHNICIAN',
    },
  });
  const lecturer = await prisma.user.upsert({
    where: { email: 'lecturer@examai.local' },
    update: { canReviewQuestions: true },
    create: {
      email: 'lecturer@examai.local',
      displayName: 'Giảng viên Demo',
      passwordHash,
      role: 'LECTURER',
      canReviewQuestions: true,
    },
  });
  const student = await prisma.user.upsert({
    where: { email: 'student@examai.local' },
    update: {},
    create: {
      email: 'student@examai.local',
      displayName: 'Thí sinh Demo',
      passwordHash,
      role: 'STUDENT',
    },
  });
  const subject = await prisma.subject.upsert({
    where: { code: 'DEMO-CS' },
    update: {},
    create: { code: 'DEMO-CS', name: 'Tin học Demo' },
  });
  await prisma.lecturerSubject.upsert({
    where: { lecturerId_subjectId: { lecturerId: lecturer.id, subjectId: subject.id } },
    update: {},
    create: { lecturerId: lecturer.id, subjectId: subject.id },
  });
  // Danh mục học kỳ cố định; giữ nguyên ngày Admin đã sửa khi chạy seed lại.
  await prisma.semester.createMany({ data: fixedSemesters(), skipDuplicates: true });
  const semester = await prisma.semester.findUniqueOrThrow({ where: { code: 'HK1-2026-2027' } });
  const administrativeClass = await prisma.administrativeClass.upsert({ where: { code: 'CNTT-K18' }, update: {}, create: { code: 'CNTT-K18', name: 'Công nghệ thông tin K18' } });
  await prisma.studentProfile.upsert({ where: { userId: student.id }, update: { administrativeClassId: administrativeClass.id }, create: { userId: student.id, studentCode: 'DEMO-0001', administrativeClassId: administrativeClass.id } });
  const demoClass = await prisma.courseSection.upsert({
    where: { code: 'DEMO-CS-01' },
    update: { lecturerId: lecturer.id, semesterId: semester.id },
    create: { subjectId: subject.id, semesterId: semester.id, lecturerId: lecturer.id, code: 'DEMO-CS-01', name: 'Lớp Demo 01', legacyTerm: semester.name },
  });
  await prisma.enrollment.upsert({
    where: { sectionId_studentId: { sectionId: demoClass.id, studentId: student.id } },
    update: {},
    create: { sectionId: demoClass.id, studentId: student.id },
  });
  const question = await prisma.question.upsert({
    where: { source_externalId: { source: 'synthetic-demo', externalId: 'demo-q-001' } },
    update: {},
    create: {
      ownerId: lecturer.id,
      subjectId: subject.id,
      content: 'Thiết bị nào dùng để nhập văn bản vào máy tính?',
      difficulty: 'EASY',
      status: 'APPROVED',
      source: 'synthetic-demo',
      sourceType: 'demo',
      license: 'Synthetic demo only',
      externalId: 'demo-q-001',
      reviewedById: lecturer.id,
      reviewedAt: new Date(),
      options: {
        create: [
          { content: 'Bàn phím', position: 0, isCorrect: true },
          { content: 'Màn hình', position: 1, isCorrect: false },
          { content: 'Loa', position: 2, isCorrect: false },
          { content: 'Máy chiếu', position: 3, isCorrect: false },
        ],
      },
    },
    include: { options: true },
  });
  let exam = await prisma.exam.findFirst({
    where: { creatorId: lecturer.id, title: 'Bài kiểm tra Demo' },
  });
  if (!exam) {
    exam = await prisma.exam.create({
      data: {
        creatorId: lecturer.id,
        subjectId: subject.id,
        semesterId: semester.id,
        type: 'CLASS_BASED',
        title: 'Bài kiểm tra Demo',
        opensAt: new Date(Date.now() - 3_600_000),
        closesAt: new Date(Date.now() + 86_400_000),
        durationSeconds: 900,
        mode: 'ASYNCHRONOUS',
        status: 'PUBLISHED',
        publishedAt: new Date(),
        scopes: { create: { sectionId: demoClass.id } },
        candidates: { create: { studentId: student.id } },
        selections: { create: { questionId: question.id, baseOrder: 0, weight: 1 } },
        questions: {
          create: {
            originalQuestionId: question.id,
            originalQuestionVersion: question.version,
            content: question.content,
            explanation: 'Bàn phím là thiết bị nhập văn bản phổ biến.',
            difficultySnapshot: question.difficulty,
            weight: 1,
            baseOrder: 0,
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
        },
      },
    });
  }
  await prisma.examScope.upsert({ where: { examId_sectionId: { examId: exam.id, sectionId: demoClass.id } }, update: {}, create: { examId: exam.id, sectionId: demoClass.id } });
  const candidate = await prisma.examCandidate.upsert({ where: { examId_studentId: { examId: exam.id, studentId: student.id } }, update: { status: 'ELIGIBLE', revokedAt: null }, create: { examId: exam.id, studentId: student.id } });
  await prisma.candidateEnrollmentSource.upsert({ where: { candidateId_sectionId: { candidateId: candidate.id, sectionId: demoClass.id } }, update: {}, create: { candidateId: candidate.id, sectionId: demoClass.id, studentId: student.id } });
  console.info({
    admin: admin.email,
    lecturer: lecturer.email,
    student: student.email,
    demoPassword: 'Demo123!',
    examId: exam.id,
  });
}

main().finally(() => prisma.$disconnect());
