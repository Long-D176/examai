// Đo tải luồng làm bài: N sinh viên cùng bắt đầu, lưu đáp án, ghi thời gian từng câu rồi nộp bài.
// Chỉ chạy trên database *_test (tự tạo và tự xóa fixture). Thay thế được cho tests/load/attempts.js khi máy không có k6.
//
//   DATABASE_URL=...examai_e2e_test API_ORIGIN=http://127.0.0.1:3001 pnpm test:load:node
//   Tùy chọn: LOAD_STUDENTS=100 LOAD_DURATION_S=60 LOAD_SAVE_INTERVAL_MS=2000 LOAD_QUESTIONS=20
import { PrismaClient } from '@prisma/client';
import { hash } from 'argon2';
import { randomUUID } from 'node:crypto';

const API = `${process.env.API_ORIGIN ?? 'http://127.0.0.1:3001'}/api/v1`;
const STUDENTS = Number(process.env.LOAD_STUDENTS ?? 100);
const DURATION_MS = Number(process.env.LOAD_DURATION_S ?? 60) * 1000;
const SAVE_INTERVAL_MS = Number(process.env.LOAD_SAVE_INTERVAL_MS ?? 2000);
const QUESTIONS = Number(process.env.LOAD_QUESTIONS ?? 20);
const PASSWORD = 'LoadTest123!';
// Ngưỡng nghiệm thu (giữ như tests/load/attempts.js).
const THRESHOLDS = { save: 1000, submit: 2000, failRate: 0.01 };

if (!new URL(process.env.DATABASE_URL ?? '').pathname.endsWith('_test')) throw new Error('Load test chỉ chạy trên database có tên kết thúc bằng _test');

type Sample = { op: string; ms: number; status: number };
type AttemptQuestion = { attempt_question_id: string; options: { id: string }[] };
type Session = { cookie: string; csrf: string; tabId: string };
const samples: Sample[] = [];
const errorBodies: string[] = [];

async function call(op: string, session: Session | null, method: string, path: string, body?: unknown) {
  const started = performance.now();
  const response = await fetch(API + path, {
    method,
    headers: { 'content-type': 'application/json', ...(session ? { cookie: session.cookie, 'x-csrf-token': session.csrf, 'x-exam-client': session.tabId } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  }).catch((error: unknown) => ({ status: 0, ok: false, json: async () => ({ error: String(error) }), headers: new Headers() }) as unknown as Response);
  samples.push({ op, ms: performance.now() - started, status: response.status });
  if (response.status >= 400 && errorBodies.filter((line) => line.startsWith(`${op} `)).length < 3) errorBodies.push(`${op} ${response.status} ${(await response.clone().text().catch(() => '')).slice(0, 160)}`);
  return response;
}

const percentile = (values: number[], p: number) => {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)];
};

async function main() {
  const prisma = new PrismaClient();
  const suffix = Date.now().toString();
  const ids: { lecturer?: string; subject?: string; exam?: string; questions: string[]; students: string[] } = { questions: [], students: [] };
  try {
    const passwordHash = await hash(PASSWORD);
    ids.lecturer = (await prisma.user.create({ data: { email: `load-lecturer-${suffix}@test.local`, displayName: 'GV tải', passwordHash, role: 'LECTURER' } })).id;
    ids.subject = (await prisma.subject.create({ data: { code: `LOAD-${suffix}`, name: 'Môn đo tải' } })).id;
    const optionsFor = (index: number) => [0, 1, 2, 3].map((position) => ({ position, content: `Phương án ${position + 1} câu ${index + 1}`, isCorrect: position === 0 }));
    for (let index = 0; index < QUESTIONS; index++) {
      ids.questions.push((await prisma.question.create({ data: { ownerId: ids.lecturer, subjectId: ids.subject, content: `Câu đo tải số ${index + 1}`, source: 'load-test', status: 'APPROVED', difficulty: 'EASY', options: { create: optionsFor(index) } } })).id);
    }
    const created = await prisma.user.createManyAndReturn({ data: Array.from({ length: STUDENTS }, (_, index) => ({ email: `load-student-${suffix}-${index}@test.local`, displayName: `SV tải ${index}`, passwordHash, role: 'STUDENT' as const })), select: { id: true, email: true } });
    ids.students = created.map((student) => student.id);
    ids.exam = (await prisma.exam.create({ data: {
      creatorId: ids.lecturer, subjectId: ids.subject, title: `Đo tải ${suffix}`, type: 'CLASS_BASED', mode: 'ASYNCHRONOUS', status: 'PUBLISHED', publishedAt: new Date(),
      opensAt: new Date(Date.now() - 60_000), closesAt: new Date(Date.now() + 2 * 3_600_000), durationSeconds: 3_600, maxAttempts: 1, shuffleQuestions: true, shuffleOptions: true,
      candidates: { create: ids.students.map((studentId) => ({ studentId })) },
      questions: { create: ids.questions.map((questionId, index) => ({ originalQuestionId: questionId, originalQuestionVersion: 1, content: `Câu đo tải số ${index + 1}`, difficultySnapshot: 'EASY' as const, weight: 1, baseOrder: index, shuffleOptions: true, source: 'load-test', options: { create: optionsFor(index) } })) },
    } })).id;
    console.log(`Fixture: ${STUDENTS} sinh viên, ${QUESTIONS} câu, ${DURATION_MS / 1000}s, lưu mỗi ${SAVE_INTERVAL_MS}ms → ${API}`);

    const deadline = Date.now() + DURATION_MS;
    const runs = await Promise.allSettled(created.map(async (student, index) => {
      await new Promise((resolve) => setTimeout(resolve, (index * 1000) / Math.max(1, STUDENTS / 10))); // tăng dần trong ~10s
      const login = await call('login', null, 'POST', '/auth/login', { email: student.email, password: PASSWORD });
      if (!login.ok) return;
      const cookies = login.headers.getSetCookie().map((value) => value.split(';')[0]);
      const session = { cookie: cookies.join('; '), csrf: ((await login.json()) as { csrfToken: string }).csrfToken, tabId: randomUUID() };
      const start = await call('start', session, 'POST', `/exams/${ids.exam}/attempts`);
      if (!start.ok) return;
      const attempt = (await start.json()) as { attempt_id: string; questions?: AttemptQuestion[] };
      let questions = attempt.questions;
      if (!questions?.length) {
        const paper = await call('paper', session, 'GET', `/attempts/${attempt.attempt_id}/questions`);
        if (!paper.ok) return;
        questions = ((await paper.json()) as { questions: AttemptQuestion[] }).questions;
      }
      if (!questions.length) throw new Error('API trả đề thi đo tải rỗng');
      const revisions = new Map<string, number>();
      while (Date.now() < deadline) {
        const question = questions[Math.floor(Math.random() * questions.length)];
        const revision = (revisions.get(question.attempt_question_id) ?? 0) + 1;
        const save = await call('save', session, 'PUT', `/attempts/${attempt.attempt_id}/answers/${question.attempt_question_id}`, { selected_option_id: question.options[Math.floor(Math.random() * 4)].id, revision, flagged: false });
        if (save.ok) revisions.set(question.attempt_question_id, revision);
        if (Math.random() < 0.3) await call('time', session, 'POST', `/attempts/${attempt.attempt_id}/questions/${question.attempt_question_id}/time`, { seconds: 5 });
        await new Promise((resolve) => setTimeout(resolve, SAVE_INTERVAL_MS * (0.75 + Math.random() * 0.5)));
      }
      await call('submit', session, 'POST', `/attempts/${attempt.attempt_id}/submit`);
    }));
    const rejected = runs.find((result) => result.status === 'rejected');
    if (rejected) throw rejected.reason;

    const ops = [...new Set(samples.map((sample) => sample.op))];
    console.log('\nop       n      ok%    p50ms  p95ms  p99ms  maxms  status');
    for (const op of ops) {
      const list = samples.filter((sample) => sample.op === op);
      const ok = list.filter((sample) => sample.status >= 200 && sample.status < 300);
      const statuses = Object.entries(list.reduce<Record<number, number>>((acc, sample) => ({ ...acc, [sample.status]: (acc[sample.status] ?? 0) + 1 }), {})).map(([code, count]) => `${code}:${count}`).join(' ');
      const ms = ok.map((sample) => sample.ms);
      const percentiles = [50, 95, 99].map((p) => percentile(ms, p).toFixed(0).padStart(5)).join('  ');
      console.log(`${op.padEnd(8)} ${String(list.length).padEnd(6)} ${((ok.length / list.length) * 100).toFixed(1).padStart(5)}  ${percentiles}  ${Math.max(0, ...ms).toFixed(0).padStart(5)}  ${statuses}`);
    }
    const failed = samples.filter((sample) => sample.status === 0 || sample.status >= 400).length / samples.length;
    const p95 = (op: string) => percentile(samples.filter((sample) => sample.op === op && sample.status < 300).map((sample) => sample.ms), 95);
    const submitted = await prisma.attempt.count({ where: { examId: ids.exam, status: { in: ['SUBMITTED', 'AUTO_SUBMITTED'] } } });
    const verdict = { failRate: +(failed * 100).toFixed(2), saveP95: Math.round(p95('save')), submitP95: Math.round(p95('submit')), submitted: `${submitted}/${STUDENTS}` };
    const pass = failed < THRESHOLDS.failRate && p95('save') < THRESHOLDS.save && p95('submit') < THRESHOLDS.submit && submitted === STUDENTS;
    if (errorBodies.length) console.log(`\nLỗi mẫu:\n  ${errorBodies.join('\n  ')}`);
    console.log(`\n${pass ? 'PASS' : 'FAIL'}`, verdict, 'ngưỡng', THRESHOLDS);
    process.exitCode = pass ? 0 : 1;
  } finally {
    if (ids.exam) {
      const where = { attempt: { examId: ids.exam } };
      await prisma.attemptAnswer.deleteMany({ where: { attemptQuestion: where } });
      await prisma.attemptOptionOrder.deleteMany({ where: { attemptQuestion: where } });
      await prisma.attemptQuestion.deleteMany({ where });
      await prisma.proctoringEvent.deleteMany({ where });
      await prisma.attempt.deleteMany({ where: { examId: ids.exam } });
      await prisma.examCandidate.deleteMany({ where: { examId: ids.exam } });
      await prisma.examQuestionOption.deleteMany({ where: { examQuestion: { examId: ids.exam } } });
      await prisma.examQuestion.deleteMany({ where: { examId: ids.exam } });
      await prisma.exam.delete({ where: { id: ids.exam } });
    }
    if (ids.questions.length) { await prisma.questionOption.deleteMany({ where: { questionId: { in: ids.questions } } }); await prisma.question.deleteMany({ where: { id: { in: ids.questions } } }); }
    if (ids.subject) await prisma.subject.delete({ where: { id: ids.subject } });
    const users = [ids.lecturer, ...ids.students].filter(Boolean) as string[];
    if (users.length) { await prisma.session.deleteMany({ where: { userId: { in: users } } }); await prisma.auditLog.deleteMany({ where: { actorId: { in: users } } }); await prisma.user.deleteMany({ where: { id: { in: users } } }); }
    await prisma.$disconnect();
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
