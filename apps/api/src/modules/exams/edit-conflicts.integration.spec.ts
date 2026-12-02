import { ConflictException } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../../prisma/prisma.service';
import type { AuthUser } from '../../shared/auth.types';
import { AcademicsController } from '../academics/academics.controller';
import { QUESTION_CHANGED_MESSAGE, QuestionsService } from '../questions/questions.service';
import { ExamsController } from './exams.controller';
import { ExamsService } from './exams.service';

const prisma = new PrismaClient();
const db = prisma as PrismaService;
const exams = new ExamsService(db);
const questions = new QuestionsService(db);
const examApi = new ExamsController(db, exams, questions);
const academics = new AcademicsController(db);
const tag = randomUUID().slice(0, 8);
const examIds: string[] = [];
const userIds: string[] = [];
const hour = 3_600_000;
const start = Date.now() + 2 * hour;
let admin: AuthUser, teacher: AuthUser, otherTeacher: AuthUser, student: AuthUser;
let subjectId = '', semesterId = '', sectionId = '', questionId = '';
const options = ['TLS', 'FTP', 'DNS', 'SMTP'].map((content, position) => ({ content, position, isCorrect: position === 0 }));

async function fixtureExam(slot: number, data: Partial<Prisma.ExamUncheckedCreateInput> = {}) {
  const opensAt = new Date(start + slot * 4 * hour);
  const exam = await prisma.exam.create({ data: {
    title: `Kỳ thi kiểm thử ${tag} ${slot}`, type: 'CLASS_BASED', creatorId: teacher.id, subjectId, semesterId,
    opensAt, closesAt: new Date(opensAt.getTime() + hour), durationSeconds: 3600, ...data,
  } });
  examIds.push(exam.id);
  return exam;
}

async function paper(examId: string) {
  await prisma.examSelection.create({ data: { examId, questionId, baseOrder: 0, weight: 1 } });
  await prisma.examScope.create({ data: { examId, sectionId } });
}

async function conflict(promise: Promise<unknown>, response: object) {
  await expect(promise).rejects.toBeInstanceOf(ConflictException);
  const error = await promise.catch((cause: ConflictException) => cause) as ConflictException;
  expect(error.getStatus()).toBe(409);
  expect(error.getResponse()).toMatchObject(response);
}

async function race(first: Promise<unknown>, second: Promise<unknown>, response: object) {
  const outcomes = await Promise.allSettled([first, second]);
  expect(outcomes.map(({ status }) => status).sort()).toEqual(['fulfilled', 'rejected']);
  const loser = outcomes.find((result) => result.status === 'rejected');
  if (loser?.status === 'rejected') await conflict(Promise.reject(loser.reason), response);
}

describe('cảnh báo trùng lịch và khóa lạc quan', () => {
  beforeAll(async () => {
    if (!new URL(process.env.DATABASE_URL ?? '').pathname.endsWith('_test')) throw new Error('Kiểm thử yêu cầu database có tên kết thúc bằng _test');
    async function makeUser(role: AuthUser['role'], name: string) {
      const user = await prisma.user.create({ data: { role, displayName: name, email: `${name}-${tag}@test.local`, passwordHash: 'test' } });
      userIds.push(user.id);
      return user;
    }
    [admin, teacher, otherTeacher, student] = await Promise.all([
      makeUser('TECHNICIAN', 'Admin'), makeUser('LECTURER', 'Lan'), makeUser('LECTURER', 'Minh'), makeUser('STUDENT', 'An'),
    ]);
    const subject = await prisma.subject.create({ data: { code: `M-${tag}`, name: 'Mạng máy tính' } });
    subjectId = subject.id;
    const semester = await prisma.semester.create({ data: { code: `K-${tag}`, name: 'Học kỳ kiểm thử', academicYear: '2026-2027', startsAt: new Date('2026-09-01'), endsAt: new Date('2027-01-01') } });
    semesterId = semester.id;
    await prisma.lecturerSubject.create({ data: { lecturerId: teacher.id, subjectId } });
    sectionId = (await prisma.courseSection.create({ data: { code: `L-${tag}`, name: 'Lớp kiểm thử', legacyTerm: semester.name, lecturerId: teacher.id, subjectId, semesterId } })).id;
    await prisma.studentProfile.create({ data: { userId: student.id, studentCode: `SV-${tag}` } });
    await prisma.enrollment.create({ data: { sectionId, studentId: student.id } });
    questionId = (await prisma.question.create({ data: { ownerId: teacher.id, subjectId, content: 'Giao thức nào bảo mật kết nối HTTPS?', difficulty: 'EASY', status: 'APPROVED', source: 'test', options: { create: options } } })).id;
  });

  afterAll(async () => {
    if (userIds.length) {
      const examId = { in: examIds };
      await prisma.$transaction([
        prisma.candidateEnrollmentSource.deleteMany({ where: { candidate: { examId } } }),
        prisma.examCandidate.deleteMany({ where: { examId } }),
        prisma.examQuestionOption.deleteMany({ where: { examQuestion: { examId } } }),
        prisma.examQuestion.deleteMany({ where: { examId } }),
        prisma.exam.deleteMany({ where: { id: examId } }),
        prisma.questionOption.deleteMany({ where: { question: { ownerId: { in: userIds } } } }),
        prisma.question.deleteMany({ where: { ownerId: { in: userIds } } }),
        prisma.enrollment.deleteMany({ where: { sectionId: { in: sectionId ? [sectionId] : [] } } }),
        prisma.courseSection.deleteMany({ where: { id: { in: sectionId ? [sectionId] : [] } } }),
        prisma.lecturerSubject.deleteMany({ where: { lecturerId: { in: userIds } } }),
        prisma.subject.deleteMany({ where: { id: { in: subjectId ? [subjectId] : [] } } }),
        prisma.semester.deleteMany({ where: { id: { in: semesterId ? [semesterId] : [] } } }),
        prisma.auditLog.deleteMany({ where: { actorId: { in: userIds } } }),
        prisma.notification.deleteMany({ where: { userId: { in: userIds } } }),
        prisma.studentProfile.deleteMany({ where: { userId: { in: userIds } } }),
        prisma.user.deleteMany({ where: { id: { in: userIds } } }),
      ]);
    }
    await prisma.$disconnect();
  });

  it('cảnh báo theo danh sách đã chốt và cho công bố sau khi xác nhận', async () => {
    const other = await fixtureExam(0, { status: 'PUBLISHED', creatorId: otherTeacher.id, mode: 'ASYNCHRONOUS', durationSeconds: 600 });
    await prisma.examCandidate.create({ data: { examId: other.id, studentId: student.id } });
    const draft = await fixtureExam(0);
    await paper(draft.id);
    const previewToken = (await examApi.publishPreview(draft.id, teacher)).token;
    await conflict(examApi.publish(draft.id, { previewToken }, teacher), {
      code: 'EXAM_SCHEDULE_CONFLICT', message: expect.stringContaining('thí sinh vẫn có thể thi lần lượt'),
      details: { conflicts: [{ studentId: student.id, studentName: student.displayName, studentCode: `SV-${tag}`, exam: { id: other.id, title: other.title, opensAt: other.opensAt, closesAt: other.closesAt } }] },
    });
    expect(await prisma.examCandidate.count({ where: { examId: draft.id } })).toBe(0);
    expect((await examApi.publish(draft.id, { previewToken, confirmScheduleConflicts: true }, teacher)).status).toBe('PUBLISHED');
    expect(await prisma.auditLog.findFirst({ where: { entityId: draft.id, action: 'Xác nhận trùng lịch thi' } })).toMatchObject({
      actorId: teacher.id, diff: { conflicts: [{ studentId: student.id, examId: other.id }] },
    });
  });

  it('công bố năm câu toán ngắn và chỉ rõ vị trí hai câu trùng', async () => {
    const stems = ['1+1 = ?', '2+2 = ?', '3+3 = ?', '5-1 = ?', '2*3 = ?', '1+1 = ?'];
    const items = await Promise.all(stems.map((content) => prisma.question.create({ data: {
      ownerId: teacher.id, subjectId, content, difficulty: 'EASY', status: 'APPROVED', source: 'test',
      options: { create: options.map((option) => ({ ...option, content: String(option.position + 2) })) },
    } })));
    const clean = await fixtureExam(8);
    const duplicate = await fixtureExam(9);
    for (const [exam, count] of [[clean, 5], [duplicate, 6]] as const) {
      await prisma.examScope.create({ data: { examId: exam.id, sectionId } });
      await prisma.examSelection.createMany({ data: items.slice(0, count).map((item, baseOrder) => ({ examId: exam.id, questionId: item.id, baseOrder, weight: 1 })) });
    }
    await expect(examApi.questionsPerAttempt(clean.id, { expectedUpdatedAt: clean.updatedAt.toISOString(), questionsPerAttempt: 6 }, teacher))
      .rejects.toMatchObject({ status: 400, response: { code: 'EXAM_QUESTION_POOL_SIZE' } });
    const size = await examApi.questionsPerAttempt(clean.id, { expectedUpdatedAt: clean.updatedAt.toISOString(), questionsPerAttempt: 5 }, teacher);
    expect(size.questionsPerAttempt).toBe(5);
    const previewToken = (await examApi.publishPreview(clean.id, teacher)).token;
    expect((await examApi.publish(clean.id, { previewToken }, teacher)).status).toBe('PUBLISHED');
    await expect(examApi.questionsPerAttempt(clean.id, { expectedUpdatedAt: size.updatedAt.toISOString(), questionsPerAttempt: 2 }, teacher))
      .rejects.toMatchObject({ status: 409 });
    await expect(examApi.publishPreview(duplicate.id, teacher)).rejects.toMatchObject({
      status: 400,
      response: { code: 'EXAM_QUESTION_QUALITY', message: expect.stringContaining('Câu 1 «1+1 = ?» trùng với câu 6 «1+1 = ?»') },
    });
  });

  it('từ chối ma trận thiếu câu trước khi ghi', async () => {
    const draft = await fixtureExam(10);
    const available = await prisma.question.count({ where: { subjectId, status: 'APPROVED', difficulty: 'EASY' } });
    await expect(examApi.rules(draft.id, {
      expectedUpdatedAt: draft.updatedAt.toISOString(), rules: [{ difficulty: 'EASY', count: available + 495, weight: 1 }],
    }, teacher)).rejects.toMatchObject({ status: 400, response: { code: 'INSUFFICIENT_QUESTIONS', message: expect.stringContaining('Mức Dễ thiếu 495 câu') } });
    expect(await prisma.examRule.count({ where: { examId: draft.id } })).toBe(0);
  });

  it('kiểm tra lịch khi tạo, sửa và xem trước công bố', async () => {
    const open = new Date(start);
    const dto = { title: 'Lịch kiểm thử', type: 'CLASS_BASED' as const, mode: 'ASYNCHRONOUS' as const, semesterId, subjectId,
      opensAt: open.toISOString(), closesAt: new Date(+open + 2 * hour).toISOString(), durationSeconds: 3600, maxAttempts: 1 };
    for (const [change, message] of [
      [{ opensAt: '2020-01-01T08:00:00Z' }, 'Thời gian mở kỳ thi đã qua'],
      [{ durationSeconds: 999999 * 60 }, 'từ 1 đến 480 phút'],
      [{ closesAt: new Date(+open + 1000).toISOString() }, 'phải dài hơn thời lượng'],
      [{ closesAt: new Date(+open - 1000).toISOString() }, 'phải sau thời gian mở'],
      [{ closesAt: '2027-01-05T10:00:00Z' }, 'Kỳ thi phải nằm trong Học kỳ kiểm thử'],
    ] as const) {
      await expect(examApi.create({ ...dto, ...change }, teacher)).rejects.toMatchObject({ status: 400, message: expect.stringContaining(message) });
      await expect(examApi.create({ ...dto, ...change, type: 'CENTRALIZED' }, admin)).rejects.toMatchObject({ status: 400, message: expect.stringContaining(message) });
    }
    const valid = await examApi.create(dto, teacher);
    examIds.push(valid.id);
    await expect(examApi.update(valid.id, { ...dto, closesAt: '2027-01-05T10:00:00Z', expectedUpdatedAt: valid.updatedAt.toISOString() }, teacher)).rejects.toMatchObject({ status: 400 });
    const old = await fixtureExam(11, { opensAt: new Date(+open - 3 * hour), closesAt: open, mode: 'ASYNCHRONOUS' });
    const previous = { ...dto, opensAt: old.opensAt.toISOString(), closesAt: old.closesAt.toISOString(), expectedUpdatedAt: old.updatedAt.toISOString() };
    await expect(examApi.update(old.id, { ...previous, title: 'Chỉ sửa tên' }, teacher)).resolves.toMatchObject({ title: 'Chỉ sửa tên' });
    await expect(examApi.publishPreview(old.id, teacher)).rejects.toMatchObject({ status: 400, message: expect.stringContaining('đã qua') });
  });

  it('hai kỳ thi công bố đồng thời chỉ có một kỳ qua khi chưa xác nhận', async () => {
    const left = await fixtureExam(1), right = await fixtureExam(1);
    await Promise.all([paper(left.id), paper(right.id)]);
    const [a, b] = await Promise.all([examApi.publishPreview(left.id, teacher), examApi.publishPreview(right.id, teacher)]);
    await race(examApi.publish(left.id, { previewToken: a.token }, teacher), examApi.publish(right.id, { previewToken: b.token }, teacher), {
      code: 'EXAM_SCHEDULE_CONFLICT', details: { conflicts: expect.arrayContaining([
        expect.objectContaining({ studentId: student.id }),
        expect.objectContaining({ lecturerId: teacher.id }),
      ]) },
    });
    const persisted = await prisma.exam.findMany({
      where: { id: { in: [left.id, right.id] } },
      orderBy: { status: 'asc' },
      select: { status: true, _count: { select: { candidates: true, questions: true } } },
    });
    expect(persisted).toEqual([
      { status: 'DRAFT', _count: { candidates: 0, questions: 0 } },
      { status: 'PUBLISHED', _count: { candidates: 1, questions: 1 } },
    ]);
  });

  it.each([
    ['P2034', undefined, 12],
    ['P2010', '40001', 13],
    ['P2010', '40P01', 14],
  ] as const)('kiểm tra lại lịch sau lỗi giao dịch %s %s', async (code, sqlState, slot) => {
    const draft = await fixtureExam(slot);
    const other = await fixtureExam(slot, { creatorId: otherTeacher.id });
    await paper(draft.id);
    const { token: previewToken } = await examApi.publishPreview(draft.id, teacher);
    const transaction = vi.spyOn(prisma, '$transaction').mockImplementationOnce(async () => {
      await prisma.exam.update({
        where: { id: other.id }, data: { status: 'PUBLISHED', candidates: { create: { studentId: student.id } } },
      });
      throw new Prisma.PrismaClientKnownRequestError('Lỗi giao dịch mô phỏng', {
        code, clientVersion: 'test', meta: sqlState ? { code: sqlState } : undefined,
      });
    });
    try {
      await conflict(examApi.publish(draft.id, { previewToken }, teacher), {
        code: 'EXAM_SCHEDULE_CONFLICT', details: { conflicts: [{ studentId: student.id, exam: { id: other.id } }] },
      });
      expect(transaction).toHaveBeenCalledTimes(2);
    } finally {
      transaction.mockRestore();
    }
  });

  it('cảnh báo trước khi bổ sung một thí sinh, bỏ qua quyền đã thu hồi', async () => {
    const other = await fixtureExam(2, { status: 'PUBLISHED', creatorId: otherTeacher.id });
    const revoked = await fixtureExam(2, { status: 'PUBLISHED', creatorId: otherTeacher.id });
    await prisma.examCandidate.createMany({ data: [
      { examId: other.id, studentId: student.id }, { examId: revoked.id, studentId: student.id, status: 'REVOKED' },
    ] });
    const target = await fixtureExam(2, { status: 'PUBLISHED' });
    await paper(target.id);
    const reason = 'Bổ sung đăng ký học';
    const preview = await examApi.reconcile(target.id, { preview: true, reason }, teacher);
    if (!('previewToken' in preview)) throw new Error('Thiếu mã xem trước');
    const dto = { reason, preview: false, previewToken: preview.previewToken };
    await conflict(examApi.reconcile(target.id, dto, teacher), {
      code: 'EXAM_SCHEDULE_CONFLICT', details: { conflicts: [{ studentId: student.id, exam: { id: other.id } }] },
    });
    expect(await examApi.reconcile(target.id, { ...dto, confirmScheduleConflicts: true }, teacher)).toMatchObject({ add: [student.id] });
  });

  it('cảnh báo trùng lịch của giảng viên khi giao ra đề và công bố', async () => {
    const other = await fixtureExam(3, { status: 'PUBLISHED' });
    const closed = await fixtureExam(3, { status: 'CLOSED' });
    const draft = await fixtureExam(3, { creatorId: admin.id, type: 'CENTRALIZED' });
    await paper(draft.id);
    const dto = { authorId: teacher.id, expectedUpdatedAt: draft.updatedAt.toISOString() };
    const warning = { code: 'LECTURER_SCHEDULE_CONFLICT', details: { conflicts: [{ lecturerId: teacher.id, exam: { id: other.id } }] } };
    await conflict(examApi.setAuthor(draft.id, dto, admin), warning);
    const saved = await examApi.setAuthor(draft.id, { ...dto, confirmScheduleConflicts: true }, admin);
    expect(saved.authorId).toBe(teacher.id);
    expect(saved.updatedAt.getTime()).toBeGreaterThan(draft.updatedAt.getTime());
    const previewToken = (await examApi.publishPreview(draft.id, teacher)).token;
    await conflict(examApi.publish(draft.id, { previewToken }, teacher), warning);
    await examApi.publish(draft.id, { previewToken, confirmScheduleConflicts: true }, teacher);
    const logs = await prisma.auditLog.findMany({ where: { entityId: draft.id, action: 'Xác nhận trùng lịch thi' } });
    expect(logs).toHaveLength(2);
    expect(JSON.stringify(logs)).not.toContain(closed.id);
  });

  it('cảnh báo khi tiếp tục thi kéo dài qua giờ mở của kỳ thi khác', async () => {
    const target = await fixtureExam(4, { status: 'PUBLISHED', frozenAt: new Date(Date.now() - 60000) });
    const other = await fixtureExam(4, { status: 'PUBLISHED', creatorId: otherTeacher.id, opensAt: target.closesAt, closesAt: new Date(target.closesAt.getTime() + hour) });
    await prisma.examCandidate.createMany({ data: [target, other].map(({ id }) => ({ examId: id, studentId: student.id })) });
    const action = { action: 'UNFREEZE' as const, reason: 'Tiếp tục kiểm thử' };
    await conflict(examApi.lifecycle(target.id, action, admin), { code: 'EXAM_SCHEDULE_CONFLICT' });
    expect((await prisma.exam.findUniqueOrThrow({ where: { id: target.id } })).closesAt).toEqual(target.closesAt);
    await examApi.lifecycle(target.id, { ...action, confirmScheduleConflicts: true }, admin);
    expect((await prisma.exam.findUniqueOrThrow({ where: { id: target.id } })).frozenAt).toBeNull();
  });

  it('giữ đúng một nội dung và một bộ phương án khi sửa câu hỏi song song', async () => {
    const q = await questions.create(teacher.id, { subjectId, content: 'Câu hỏi để sửa đồng thời?', difficulty: 'EASY', options });
    const edit = (label: string) => questions.update(q.id, teacher.id, {
      subjectId, version: q.version, content: `Nội dung ${label}?`, difficulty: 'EASY',
      options: options.map((option) => ({ ...option, content: `${label} ${option.content}` })),
    });
    await race(edit('A'), edit('B'), { message: QUESTION_CHANGED_MESSAGE });
    const saved = await prisma.question.findUniqueOrThrow({ where: { id: q.id }, include: { options: true } });
    expect(saved.version).toBe(q.version + 1);
    expect(saved.options).toHaveLength(4);
    expect(saved.options.every((option) => option.content.startsWith(saved.content.includes('A') ? 'A ' : 'B '))).toBe(true);
  });

  it('chỉ ghi một lần khi kỹ thuật viên sửa thông tin và giảng viên sửa ma trận cùng phiên bản', async () => {
    const draft = await fixtureExam(5, { creatorId: admin.id, authorId: teacher.id, type: 'CENTRALIZED' });
    const expectedUpdatedAt = draft.updatedAt.toISOString();
    const changes = {
      expectedUpdatedAt, type: 'CENTRALIZED' as const, subjectId, semesterId, title: 'Tên kỳ thi mới',
      opensAt: draft.opensAt.toISOString(), closesAt: draft.closesAt.toISOString(), durationSeconds: 3600, mode: 'SYNCHRONOUS' as const, maxAttempts: 1,
    };
    const rules = [{ difficulty: 'EASY' as const, count: 1, weight: 1 }];
    await race(examApi.update(draft.id, changes, admin), examApi.rules(draft.id, { expectedUpdatedAt, rules }, teacher), { code: 'EXAM_CHANGED' });
    const saved = await prisma.exam.findUniqueOrThrow({ where: { id: draft.id }, include: { rules: true } });
    expect(saved.updatedAt.getTime()).toBeGreaterThan(draft.updatedAt.getTime());
    expect(Number(saved.title === changes.title) + saved.rules.length).toBe(1);
    await conflict(examApi.questions(draft.id, { expectedUpdatedAt, questions: [{ questionId, weight: 1, pinned: true }] }, teacher), { code: 'EXAM_CHANGED' });
  });

  it('bảo vệ cả bốn danh mục và vẫn chấp nhận client cũ bỏ token', async () => {
    const subject = await prisma.subject.findUniqueOrThrow({ where: { id: subjectId } });
    const topic = await prisma.subjectTopic.create({ data: { subjectId, name: 'Chủ đề gốc' } });
    const semester = await prisma.semester.findUniqueOrThrow({ where: { id: semesterId } });
    const section = await prisma.courseSection.findUniqueOrThrow({ where: { id: sectionId } });
    const data = (item: { updatedAt: Date }, name: string) => ({ name, expectedUpdatedAt: item.updatedAt.toISOString() });
    const updateSubject = (name: string) => academics.updateSubject(subjectId, { ...data(subject, name), code: subject.code }, admin);
    const updateTopic = (name: string) => academics.updateTopic(subjectId, topic.id, data(topic, name), admin);
    const updateSemester = (name: string) => academics.updateSemester(semesterId, {
      ...data(semester, name), code: semester.code, academicYear: semester.academicYear, startsAt: semester.startsAt.toISOString(), endsAt: semester.endsAt.toISOString(),
    }, admin);
    const updateSection = (name: string) => academics.updateCourseSection(sectionId, { ...data(section, name), code: section.code, lecturerId: teacher.id }, admin);
    for (const update of [updateSubject, updateTopic, updateSemester, updateSection]) {
      await race(update('Bản thứ nhất'), update('Bản thứ hai'), { code: 'RECORD_CHANGED' });
    }
    const legacy = await academics.updateTopic(subjectId, topic.id, { name: 'Bản từ client cũ' }, admin);
    expect(legacy.name).toBe('Bản từ client cũ');
  });
});
