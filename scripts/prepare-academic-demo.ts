import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { PrismaService } from '../apps/api/src/prisma/prisma.service';
import { ExamsService } from '../apps/api/src/modules/exams/exams.service';

// Additive only: never resets accounts, enrollments, old exams or attempts.
const prisma = new PrismaService();
const service = new ExamsService(prisma);
const prefix = 'DEMO-ACADEMIC-20260921';
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
async function protectedData(ids?: string[]) {
  return {
    attempts: await prisma.attempt.findMany({ orderBy: { id: 'asc' } }),
    answers: await prisma.attemptAnswer.findMany({ orderBy: { attemptQuestionId: 'asc' } }),
    snapshots: await prisma.examQuestion.findMany({ where: ids ? { id: { in: ids } } : {}, orderBy: { id: 'asc' }, include: { options: { orderBy: { id: 'asc' } } } }),
  };
}
async function main() {
  const url = new URL(process.env.DATABASE_URL ?? '');
  assert(['localhost', '127.0.0.1'].includes(url.hostname), 'Demo script is local-only');
  const before = await protectedData();
  const admin = await prisma.user.findUniqueOrThrow({ where: { email: 'admin@examai.local' } });
  const lecturer = await prisma.user.findUniqueOrThrow({ where: { email: 'lecturer@examai.local' } });
  const student = await prisma.user.findUniqueOrThrow({ where: { email: 'student@examai.local' } });
  assert(admin.role === 'TECHNICIAN' && lecturer.role === 'LECTURER' && student.role === 'STUDENT');
  assert([admin, lecturer, student].every((u) => u.status === 'ACTIVE'));
  const { subject, semester, sections, questions } = await prisma.$transaction(async (tx) => {
    const subject = await tx.subject.upsert({ where: { code: prefix }, update: {}, create: { code: prefix, name: 'Tin học cơ sở — DEMO tổng hợp' } });
    await tx.lecturerSubject.upsert({ where: { lecturerId_subjectId: { lecturerId: lecturer.id, subjectId: subject.id } }, update: {}, create: { lecturerId: lecturer.id, subjectId: subject.id } });
    const semester = await tx.semester.upsert({ where: { code: prefix }, update: {}, create: { code: prefix, name: 'Học kỳ DEMO — không phải lịch đào tạo chính thức', academicYear: '2026-2027', startsAt: new Date('2026-09-01T00:00:00Z'), endsAt: new Date('2027-08-31T23:59:59Z'), mappingVerified: true } });
    const sections = [];
    for (const suffix of ['01', '02']) {
      const section = await tx.courseSection.upsert({ where: { code: `${prefix}-${suffix}` }, update: {}, create: { code: `${prefix}-${suffix}`, name: `Tin học DEMO — nhóm ${suffix}`, legacyTerm: semester.name, subjectId: subject.id, semesterId: semester.id, lecturerId: lecturer.id } });
      await tx.enrollment.upsert({ where: { sectionId_studentId: { sectionId: section.id, studentId: student.id } }, update: {}, create: { sectionId: section.id, studentId: student.id } });
      sections.push(section);
    }
    const seeds = [
      ['Thiết bị nào dùng để nhập văn bản?', ['Bàn phím', 'Màn hình', 'Loa', 'Máy chiếu'], 0],
      ['Phím tắt nào thường dùng để sao chép trên Windows?', ['Ctrl + X', 'Ctrl + C', 'Ctrl + V', 'Ctrl + Z'], 1],
      ['Công thức trong bảng tính thường bắt đầu bằng ký tự nào?', ['#', '@', '=', '&'], 2],
      ['Đơn vị nào dưới đây dùng để đo dung lượng dữ liệu?', ['Hertz', 'Mét', 'Giây', 'Byte'], 3],
      ['Hành động nào giúp bảo vệ tài khoản?', ['Chia sẻ mật khẩu', 'Bật xác thực hai yếu tố', 'Dùng chung mật khẩu ở mọi nơi', 'Đăng mật khẩu công khai'], 1],
    ] as const;
    const questions = [];
    for (const [index, [content, options, correct]] of seeds.entries()) {
      questions.push(await tx.question.upsert({ where: { source_externalId: { source: prefix, externalId: String(index) } }, update: {}, create: {
        ownerId: lecturer.id, subjectId: subject.id, content, difficulty: 'EASY', status: 'APPROVED', source: prefix, sourceType: 'synthetic-demo', license: 'Synthetic demo only', externalId: String(index), reviewedById: lecturer.id, reviewedAt: new Date(), reviewComment: 'Câu tổng hợp dành riêng cho demo; không lấy từ dữ liệu nhập.',
        options: { create: options.map((content, position) => ({ content, position, isCorrect: position === correct })) },
      } }));
    }
    return { subject, semester, sections, questions };
  });
  const now = Date.now();
  const plans = [
    { title: '[DEMO] Admin — thi toàn học phần, mở ngay', owner: admin, type: 'CENTRALIZED', mode: 'ASYNCHRONOUS', start: now - 60000, end: now + 7 * 86400000, duration: 1200, attempts: 1, publish: true },
    { title: '[DEMO] Giảng viên — luyện tập 3 lượt, mở ngay', owner: lecturer, type: 'CLASS_BASED', mode: 'ASYNCHRONOUS', start: now - 60000, end: now + 7 * 86400000, duration: 900, attempts: 3, publish: true },
    { title: '[DEMO] Giảng viên — thi đồng thời, ngày mai', owner: lecturer, type: 'CLASS_BASED', mode: 'SYNCHRONOUS', start: now + 86400000, end: now + 86400000 + 2700000, duration: 2700, attempts: 1, publish: true },
    { title: '[DEMO] Admin — đề nháp để thực hành công bố', owner: admin, type: 'CENTRALIZED', mode: 'ASYNCHRONOUS', start: now + 86400000, end: now + 7 * 86400000, duration: 1200, attempts: 1, publish: false },
  ] as const;
  const output = [];
  for (const plan of plans) {
    let exam = await prisma.exam.findFirst({ where: { subjectId: subject.id, title: plan.title, creatorId: plan.owner.id } });
    if (!exam) exam = await prisma.exam.create({ data: {
      creatorId: plan.owner.id, subjectId: subject.id, semesterId: semester.id, type: plan.type, mode: plan.mode, title: plan.title,
      opensAt: new Date(plan.start), closesAt: new Date(plan.end), durationSeconds: plan.duration, maxAttempts: plan.attempts,
      selections: { create: questions.map((q, baseOrder) => ({ questionId: q.id, baseOrder, weight: 1 })) },
      ...(plan.type === 'CLASS_BASED' ? { scopes: { create: { sectionId: sections[0].id } } } : {}),
    } });
    if (plan.publish && exam.status === 'DRAFT') await service.publish(exam.id, plan.owner);
    const verified = await prisma.exam.findUniqueOrThrow({ where: { id: exam.id }, include: { candidates: { include: { sources: true } }, _count: { select: { questions: true, scopes: true } } } });
    if (plan.publish) {
      assert.equal(verified._count.questions, 5);
      assert.equal(verified.candidates.length, 1, 'Double enrollment must not duplicate candidates');
      assert.equal(verified.candidates[0].studentId, student.id);
      assert.equal(verified._count.scopes, plan.type === 'CENTRALIZED' ? 2 : 1);
    }
    output.push({ id: exam.id, title: exam.title, status: verified.status, opensAt: exam.opensAt, closesAt: exam.closesAt, questions: verified._count.questions, candidates: verified.candidates.length });
  }
  const after = await protectedData(before.snapshots.map((q) => q.id));
  assert.equal(digest(after), digest(before), 'Existing attempts, answers and snapshots must remain unchanged');
  console.info(JSON.stringify({ exams: output, preserved: { attempts: before.attempts.length, answers: before.answers.length, snapshots: before.snapshots.length }, deleted: 0 }, null, 2));
}
main().catch((error) => { console.error(error.message); process.exitCode = 1; }).finally(() => prisma.$disconnect());
