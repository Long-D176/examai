import { afterAll, beforeAll, expect, it } from '../../apps/api/node_modules/vitest';
import { PrismaClient } from '@prisma/client';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { hash } from 'argon2';
import { randomUUID } from 'node:crypto';

const req = createRequire(resolve(process.cwd(), 'package.json'));
req('ts-node/register/transpile-only');
req('reflect-metadata');
const { NestFactory } = req('@nestjs/core');
const { ValidationPipe } = req('@nestjs/common');
const request = req('supertest');
const { AppModule } = req('./src/app.module.ts');
const { ApiExceptionFilter } = req('./src/shared/api-exception.filter.ts');
const db = new PrismaClient();
const stamp = Date.now();
const users: Record<string, { id: string; email: string }> = {};
const agents: Record<string, ReturnType<typeof request.agent>> = {};
const csrf: Record<string, string> = {};
const exams: string[] = [];
let app: Awaited<ReturnType<typeof NestFactory.create>>;
let subject = '';
let question = '';
let attempt: { attempt_id: string; questions: { attempt_question_id: string; options: { id: string }[] }[] };
const prefix = '/api/v1';
const password = 'Security123!';
const send = (role: string, method: string, path: string, body?: unknown) => agents[role][method](prefix + path).set('x-csrf-token', csrf[role]).send(body);
const options = [0, 1, 2, 3].map(position => ({ position, content: `Lựa chọn ${position}`, isCorrect: position === 0 }));
async function exam(opensAt = new Date(Date.now() - 60000), closesAt = new Date(Date.now() + 3600000)) {
  const e = await db.exam.create({ data: {
    creatorId: users.author.id, subjectId: subject, title: `SEC ${stamp}`, type: 'CLASS_BASED', mode: 'ASYNCHRONOUS', status: 'PUBLISHED', publishedAt: new Date(), opensAt, closesAt,
    durationSeconds: 900, maxAttempts: 1, shuffleQuestions: false, shuffleOptions: false, requireFullscreen: false, proctoringLevel: 'BASIC',
    candidates: { create: ['a', 'b'].map(role => ({ studentId: users[role].id })) },
    questions: { create: { originalQuestionId: question, originalQuestionVersion: 1, content: 'Nội dung tổng hợp', source: 'synthetic-security', difficultySnapshot: 'EASY', weight: 1, baseOrder: 0, shuffleOptions: false, options: { create: options } } },
  } });
  exams.push(e.id); return e;
}
beforeAll(async () => {
  if (!new URL(process.env.DATABASE_URL ?? '').pathname.endsWith('_test')) throw new Error('Bắt buộc DB _test');
  const passwordHash = await hash(password);
  for (const role of ['a', 'b', 'outsider', 'author', 'reviewer', 'other', 'admin']) {
    const email = `sec-${role}-${stamp}@test.local`;
    users[role] = await db.user.create({ data: { email, displayName: role, passwordHash, role: role === 'admin' ? 'TECHNICIAN' : ['a', 'b', 'outsider'].includes(role) ? 'STUDENT' : 'LECTURER', canReviewQuestions: true } });
  }
  subject = (await db.subject.create({ data: { code: `SEC-${stamp}`, name: 'Bảo mật' } })).id;
  await db.lecturerSubject.createMany({ data: ['author', 'reviewer'].map(role => ({ lecturerId: users[role].id, subjectId: subject })) });
  question = (await db.question.create({ data: { ownerId: users.author.id, subjectId: subject, content: 'Câu hỏi tổng hợp', source: 'synthetic-security', status: 'PENDING', difficulty: 'EASY', options: { create: options } } })).id;
  app = await NestFactory.create(AppModule, { logger: false });
  app.setGlobalPrefix('api/v1'); app.use(req('cookie-parser')());
  app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }));
  app.useGlobalFilters(new ApiExceptionFilter()); await app.init();
  for (const role of Object.keys(users)) {
    agents[role] = request.agent(app.getHttpServer());
    const login = await agents[role].post(prefix + '/auth/login').send({ email: users[role].email, password }).expect(201);
    csrf[role] = login.body.csrfToken;
  }
  const e = await exam();
  attempt = (await send('b', 'post', `/exams/${e.id}/attempts`).expect(201)).body;
});
afterAll(async () => {
  const ids = Object.values(users).map(u => u.id);
  await app?.close();
  if (exams.length) {
    const aw = { attempt: { examId: { in: exams } } };
    await db.attemptAnswer.deleteMany({ where: { attemptQuestion: aw } });
    await db.attemptOptionOrder.deleteMany({ where: { attemptQuestion: aw } });
    await db.attemptQuestion.deleteMany({ where: aw });
    await db.proctoringEvent.deleteMany({ where: aw });
    await db.attempt.deleteMany({ where: { examId: { in: exams } } });
    await db.examCandidate.deleteMany({ where: { examId: { in: exams } } });
    await db.examQuestionOption.deleteMany({ where: { examQuestion: { examId: { in: exams } } } });
    await db.examQuestion.deleteMany({ where: { examId: { in: exams } } });
    await db.exam.deleteMany({ where: { id: { in: exams } } });
  }
  if (question) { await db.questionOption.deleteMany({ where: { questionId: question } }); await db.question.deleteMany({ where: { id: question } }); }
  if (subject) await db.subject.deleteMany({ where: { id: subject } });
  await db.notification.deleteMany({ where: { userId: { in: ids } } });
  await db.auditLog.deleteMany({ where: { actorId: { in: ids } } });
  await db.session.deleteMany({ where: { userId: { in: ids } } });
  await db.user.deleteMany({ where: { id: { in: ids } } }); await db.$disconnect();
});

it('SEC-001: SV khác không đọc/lưu/nộp/giám sát bài người khác', async () => {
  const q = attempt.questions[0];
  for (const [method, path, body] of [
    ['get', `/attempts/${attempt.attempt_id}`, undefined],
    ['put', `/attempts/${attempt.attempt_id}/answers/${q.attempt_question_id}`, { selected_option_id: q.options[0].id, revision: 1, flagged: false }],
    ['post', `/attempts/${attempt.attempt_id}/submit`, undefined],
    ['post', `/attempts/${attempt.attempt_id}/events/batch`, { events: [{ clientEventId: randomUUID(), type: 'TAB_HIDDEN', clientTime: new Date().toISOString() }] }],
  ] as const) {
    const r = await send('a', method, path, body);
    expect(r.status).toBe(404); expect(r.body.questions).toBeUndefined();
  }
});
it('SEC-002: chặn trước mở, sau đóng và ngoài danh sách', async () => {
  const future = await exam(new Date(Date.now() + 600000));
  const past = await exam(new Date(Date.now() - 3600000), new Date(Date.now() - 600000));
  for (const e of [future, past]) expect((await send('a', 'post', `/exams/${e.id}/attempts`)).status).toBe(403);
  expect((await send('outsider', 'post', `/exams/${exams[0]}/attempts`)).status).toBe(403);
});
it('SEC-003: chặn option/câu ngoài snapshot và không rò đáp án', async () => {
  const view = await send('b', 'get', `/attempts/${attempt.attempt_id}`).expect(200);
  expect(JSON.stringify(view.body)).not.toMatch(/isCorrect|explanation|context|shuffleSeed|passwordHash/);
  const q = attempt.questions[0];
  await send('b', 'put', `/attempts/${attempt.attempt_id}/answers/${q.attempt_question_id}`, { selected_option_id: randomUUID(), revision: 1, flagged: false }).expect(400);
  await send('b', 'put', `/attempts/${attempt.attempt_id}/answers/${randomUUID()}`, { selected_option_id: q.options[0].id, revision: 1, flagged: false }).expect(400);
});
it('SEC-004: giới hạn số sự kiện phía server', async () => {
  const old = process.env.EVENT_CAP_PER_ATTEMPT; process.env.EVENT_CAP_PER_ATTEMPT = '1';
  const body = () => ({ events: [{ clientEventId: randomUUID(), type: 'TAB_HIDDEN', clientTime: new Date().toISOString() }] });
  try { await send('b', 'post', `/attempts/${attempt.attempt_id}/events/batch`, body()).expect(201); await send('b', 'post', `/attempts/${attempt.attempt_id}/events/batch`, body()).expect(400); }
  finally { if (old === undefined) delete process.env.EVENT_CAP_PER_ATTEMPT; else process.env.EVENT_CAP_PER_ATTEMPT = old; }
});
it('SEC-005: năm lần nộp song song chỉ chấm một lần; replay không đổi điểm', async () => {
  const q = attempt.questions[0];
  await send('b', 'put', `/attempts/${attempt.attempt_id}/answers/${q.attempt_question_id}`, { selected_option_id: q.options[0].id, revision: 1, flagged: false }).expect(200);
  const responses = await Promise.all(Array.from({ length: 5 }, () => send('b', 'post', `/attempts/${attempt.attempt_id}/submit`)));
  expect(responses.map(r => r.status).every(s => s === 201 || s === 409)).toBe(true);
  const stored = await db.attempt.findUniqueOrThrow({ where: { id: attempt.attempt_id } });
  expect(stored.status).toBe('SUBMITTED'); expect(stored.submittedAt).not.toBeNull();
  expect(stored.score?.toString()).toBe('10'); expect(stored.correctCount).toBe(1);
  await send('b', 'put', `/attempts/${attempt.attempt_id}/answers/${q.attempt_question_id}`, { selected_option_id: q.options[1].id, revision: 2, flagged: false }).expect(409);
  await send('b', 'post', `/attempts/${attempt.attempt_id}/submit`);
  const after = await db.attempt.findUniqueOrThrow({ where: { id: attempt.attempt_id } });
  expect(after.score).toEqual(stored.score); expect(after.submittedAt).toEqual(stored.submittedAt);
  expect(await db.notification.count({ where: { userId: users.b.id, dedupeKey: { contains: attempt.attempt_id } } })).toBe(1);
});
it('SEC-006: sau hạn giờ server từ chối lưu và giữ nguyên điểm', async () => {
  const e = await exam(); const a = (await send('a', 'post', `/exams/${e.id}/attempts`).expect(201)).body;
  await db.attempt.update({ where: { id: a.attempt_id }, data: { deadlineAt: new Date(Date.now() - 1) } });
  const q = a.questions[0];
  await send('a', 'put', `/attempts/${a.attempt_id}/answers/${q.attempt_question_id}`, { selected_option_id: q.options[0].id, revision: 1, flagged: false }).expect(409);
  expect((await db.attempt.findUniqueOrThrow({ where: { id: a.attempt_id } })).score?.toString()).toBe('0');
});
it('SEC-007: GV khác môn bị chặn; tác giả tự duyệt đơn lẻ/hàng loạt có audit', async () => {
  // Kỳ thi riêng dùng 404 để không tiết lộ sự tồn tại; kiểm tra môn bị từ chối bằng 403 riêng.
  await send('other', 'get', `/exams/${exams[0]}`).expect(404);
  await send('other', 'get', `/exams/${exams[0]}/integrity`).expect(404);
  await send('other', 'get', `/exams/${exams[0]}/attempts`).expect(404);
  await send('other', 'post', `/exams/${exams[0]}/publish-results`, { showScore: true, showAnswers: false, showExplanations: false }).expect(404);
  await send('other', 'post', '/questions', { subjectId: subject, content: 'Xâm nhập', difficulty: 'EASY', options: options.map(({ content, isCorrect }) => ({ content, isCorrect })) }).expect(403);
  await send('other', 'patch', `/exams/${exams[0]}`, { title: 'Xâm nhập', subjectId: subject, semesterId: randomUUID(), type: 'CLASS_BASED', mode: 'ASYNCHRONOUS', opensAt: new Date().toISOString(), closesAt: new Date(Date.now() + 3600000).toISOString(), durationSeconds: 900, maxAttempts: 1, shuffleQuestions: false, shuffleOptions: false, expectedUpdatedAt: new Date().toISOString() }).expect(404);
  expect([403, 404]).toContain((await send('other', 'get', `/questions/${question}`)).status);
  await send('other', 'patch', `/questions/${question}`, { subjectId: subject, content: 'Xâm nhập', difficulty: 'EASY', version: 1, options: options.map(({ content, isCorrect }) => ({ content, isCorrect })) }).expect(404);
  await send('author', 'post', `/questions/${question}/approve`, { version: 1 }).expect(201);
  expect((await db.auditLog.findFirstOrThrow({ where: { entityId: question, action: 'Duyệt câu hỏi' } })).diff).toMatchObject({ metadata: { selfApproval: true } });
  // Cùng nội dung hợp lệ; chuyển lại PENDING chỉ để kiểm đường bulk độc lập.
  await db.question.update({ where: { id: question }, data: { status: 'PENDING' } });
  const bulk = await send('author', 'post', '/questions/bulk-approve', { ids: [question] }).expect(201);
  expect(bulk.body.approved).toBe(1);
  expect((await db.question.findUniqueOrThrow({ where: { id: question } })).status).toBe('APPROVED');
  expect((await db.auditLog.findFirstOrThrow({ where: { entityId: question, action: 'Duyệt câu hỏi hàng loạt' } })).diff).toMatchObject({ metadata: { selfApproval: true } });
});
it.each(['role', 'score', 'status', 'canReviewQuestions', 'mustChangePassword'])('SEC-008: mass assignment %s bị từ chối', async field => {
  await send('a', 'put', `/attempts/${attempt.attempt_id}/answers/${attempt.questions[0].attempt_question_id}`, { revision: 1, flagged: false, [field]: true }).expect(400);
});
it('SEC-010: chỉ Admin xem và lọc audit tự duyệt, phân biệt người khác duyệt', async () => {
  await send('author', 'get', '/audit?selfApproval=true').expect(403);
  await request(app.getHttpServer()).get(prefix + '/audit?selfApproval=true').expect(401);
  const self = await send('admin', 'get', `/audit?selfApproval=true&search=${question}`).expect(200);
  expect(self.body.items).toHaveLength(2);
  expect(self.body.items.every((item: { diff: { metadata: { selfApproval: boolean } } }) => item.diff.metadata.selfApproval)).toBe(true);
  await db.question.update({ where: { id: question }, data: { status: 'PENDING' } });
  await send('reviewer', 'post', `/questions/${question}/approve`, { version: 1 }).expect(201);
  const other = await send('admin', 'get', `/audit?selfApproval=false&search=${question}`).expect(200);
  expect(other.body.items).toHaveLength(1);
  expect(other.body.items[0].diff).toEqual({ metadata: { selfApproval: false }, version: 1 });
});
it('SEC-009: lỗi đăng nhập đồng nhất, không thể giả XFF để lách giới hạn email chuẩn hóa', async () => {
  const agent = request(app.getHttpServer());
  const wrong = await agent.post(prefix + '/auth/login').send({ email: users.outsider.email, password: 'Incorrect123!' }).expect(401);
  const absent = await agent.post(prefix + '/auth/login').send({ email: `absent-${stamp}@test.local`, password: 'Incorrect123!' }).expect(401);
  expect(wrong.body.message).toBe(absent.body.message);
  for (let i = 0; i < 12; i++) {
    const email = i % 2 ? ` ${users.outsider.email.toUpperCase()} ` : users.outsider.email;
    const r = await agent.post(prefix + '/auth/login').set('X-Forwarded-For', `192.0.2.${i + 1}`).send({ email, password: 'Incorrect123!' });
    expect(r.status).toBe(i >= 8 ? 429 : 401);
  }
});
