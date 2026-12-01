// Chạy luồng kỳ thi đầy đủ qua REST API thật (không ghi thẳng DB):
//   Admin: tạo 15 sinh viên, lớp học phần môn AI/ML, phân công giảng viên, xếp lớp
//   Giảng viên: tạo kỳ thi theo lớp, chọn 12 câu ĐÃ DUYỆT từ ngân hàng, công bố
//   15 sinh viên: đăng nhập, làm bài, nộp
//   Giảng viên: đóng kỳ thi, công bố điểm, đọc bảng điểm + thống kê
// Prisma chỉ dùng để ĐỌC đáp án đúng nhằm mô phỏng sinh viên giỏi/kém khác nhau.
//
//   pnpm exec tsx scripts/demo-exam-flow.ts
//   Tùy chọn: DEMO_STUDENTS=15 DEMO_QUESTIONS=12 API_ORIGIN=http://localhost:3000
import { PrismaClient } from '@prisma/client';

const API = `${process.env.API_ORIGIN ?? 'http://localhost:3000'}/api/v1`;
const STUDENTS = Number(process.env.DEMO_STUDENTS ?? 15);
const QUESTIONS = Number(process.env.DEMO_QUESTIONS ?? 12);
const PASSWORD = 'Demo123!'; // cùng mật khẩu demo của prisma/seed.ts
const SUBJECT_CODE = 'DL-CV'; // trước D114: COLLECTED-AI-MACHINE-LEARNING-DATA-SCIENCE
const SEMESTER_CODE = 'HK1 26/27';
const SECTION_CODE = 'AIML-DEMO-01';
const NAMES = ['Nguyễn Văn An', 'Trần Thị Bình', 'Lê Hoàng Cường', 'Phạm Thu Dung', 'Hoàng Minh Đức', 'Vũ Thị Giang', 'Đặng Quốc Hải', 'Bùi Ngọc Hân', 'Đỗ Trung Hiếu', 'Ngô Thị Hương', 'Dương Văn Khánh', 'Lý Thị Lan', 'Mai Đức Long', 'Hồ Thị Mai', 'Phan Văn Nam', 'Trịnh Thị Oanh', 'Đinh Công Phúc', 'Lương Thị Quỳnh', 'Tạ Minh Sơn', 'Cao Thị Trang'];

type Session = { cookie: string; csrf: string; label: string };

async function call<T = any>(session: Session | null, method: string, path: string, body?: unknown, okStatuses: number[] = []): Promise<{ status: number; data: T }> {
  for (let attempt = 0; ; attempt++) {
    const response = await fetch(API + path, {
      method,
      headers: { 'content-type': 'application/json', ...(session ? { cookie: session.cookie, 'x-csrf-token': session.csrf } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (response.status === 429 && attempt < 10) { await new Promise((r) => setTimeout(r, 3000)); continue; }
    const text = await response.text();
    const data = text ? JSON.parse(text) : null;
    if (!response.ok && !okStatuses.includes(response.status)) throw new Error(`${session?.label ?? 'anon'} ${method} ${path} → ${response.status} ${text.slice(0, 300)}`);
    return { status: response.status, data };
  }
}

async function login(email: string, label: string): Promise<Session> {
  for (let attempt = 0; ; attempt++) {
    const response = await fetch(`${API}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: PASSWORD }) });
    if (response.status === 429 && attempt < 20) { await new Promise((r) => setTimeout(r, 5000)); continue; }
    if (!response.ok) throw new Error(`Đăng nhập ${email} thất bại: ${response.status} ${await response.text()}`);
    const cookie = response.headers.getSetCookie().map((v) => v.split(';')[0]).join('; ');
    return { cookie, csrf: ((await response.json()) as { csrfToken: string }).csrfToken, label };
  }
}

async function main() {
  const prisma = new PrismaClient();
  try {
    // ── 1. TECHNICIAN ────────────────────────────────────────────────────────────
    const admin = await login('admin@examai.local', 'admin');
    const subject = (await call(admin, 'GET', '/subjects')).data.items.find((s: any) => s.code === SUBJECT_CODE);
    const semester = (await call(admin, 'GET', '/semesters')).data.items.find((s: any) => s.code === SEMESTER_CODE);
    const lecturer = (await call(admin, 'GET', '/users?role=LECTURER&pageSize=100')).data.items.find((u: any) => u.email === 'lecturer@examai.local');
    if (!subject || !semester || !lecturer) throw new Error('Thiếu môn AI/ML, học kỳ HK1 26/27 hoặc giảng viên lecturer@examai.local');
    console.log(`[Admin] Môn: ${subject.name} | Học kỳ: ${semester.name} | GV: ${lecturer.displayName}`);

    const studentIds: { id: string; email: string; name: string }[] = [];
    for (let i = 0; i < STUDENTS; i++) {
      const email = `sv${String(i + 1).padStart(2, '0')}.aiml@examai.local`;
      const created = await call(admin, 'POST', '/users', { email, displayName: NAMES[i], password: PASSWORD, role: 'STUDENT' }, [409]);
      let id = created.data?.id;
      if (created.status === 409) id = (await prisma.user.findUniqueOrThrow({ where: { email } })).id;
      await call(admin, 'PUT', `/admin/students/${id}/profile`, { studentCode: `SV26AI${String(i + 1).padStart(3, '0')}` });
      studentIds.push({ id, email, name: NAMES[i] });
    }
    console.log(`[Admin] ${studentIds.length} tài khoản sinh viên sẵn sàng`);

    const sections = (await call(admin, 'GET', `/course-sections?subjectId=${subject.id}&semesterId=${semester.id}`)).data.items;
    let section = sections.find((s: any) => s.code === SECTION_CODE);
    if (!section) section = (await call(admin, 'POST', '/course-sections', { subjectId: subject.id, semesterId: semester.id, lecturerId: lecturer.id, code: SECTION_CODE, name: 'AI/ML — Lớp demo 01' })).data;
    await call(admin, 'PUT', `/classes/${section.id}/members`, { studentIds: studentIds.map((s) => s.id), confirmConflicts: true });
    console.log(`[Admin] Lớp học phần ${SECTION_CODE} — phụ trách: ${lecturer.displayName}, ${studentIds.length} sinh viên đã xếp lớp`);

    // ── 2. GIẢNG VIÊN tạo đề ────────────────────────────────────────────────
    const gv = await login('lecturer@examai.local', 'lecturer');
    const now = Date.now();
    const title = `Kiểm tra AI/ML — ${QUESTIONS} câu (${new Date(now).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })})`;
    const exam = (await call(gv, 'POST', '/exams', {
      subjectId: subject.id, semesterId: semester.id, type: 'CLASS_BASED', mode: 'ASYNCHRONOUS', title,
      opensAt: new Date(now - 60_000).toISOString(), closesAt: new Date(now + 3 * 3_600_000).toISOString(),
      durationSeconds: 30 * 60, maxAttempts: 1, shuffleQuestions: true, shuffleOptions: true,
    })).data;

    const bank = (await call(gv, 'GET', `/questions?subjectId=${subject.id}&status=APPROVED&limit=100`)).data;
    // Loại câu trùng/gần trùng (API chặn công bố đề có hai câu gần trùng).
    const words = (text: string) => new Set(text.toLowerCase().normalize('NFC').split(/[^\p{L}\p{N}]+/u).filter(Boolean));
    const jaccard = (a: Set<string>, b: Set<string>) => [...a].filter((w) => b.has(w)).length / new Set([...a, ...b]).size;
    const approved: any[] = [];
    for (const q of (bank.items ?? bank).filter((q: any) => q.status === 'APPROVED' && q.subjectId === subject.id))
      if (!approved.some((kept) => jaccard(words(kept.content), words(q.content)) >= 0.8)) approved.push(q);
    if (approved.length < QUESTIONS) throw new Error(`Ngân hàng chỉ có ${approved.length} câu đã duyệt, cần ${QUESTIONS}`);
    const picked = [...approved].sort(() => Math.random() - 0.5).slice(0, QUESTIONS);
    const selection = await call(gv, 'PUT', `/exams/${exam.id}/questions`, { expectedUpdatedAt: exam.updatedAt, questions: picked.map((q: any) => ({ questionId: q.id, weight: 1 })) });
    await call(gv, 'PUT', `/exams/${exam.id}/scope`, { expectedUpdatedAt: selection.data.updatedAt, sectionIds: [section.id] });
    const preview = (await call(gv, 'GET', `/exams/${exam.id}/publish-preview`)).data;
    await call(gv, 'POST', `/exams/${exam.id}/publish`, { previewToken: preview.token });
    console.log(`[GV] Tạo & công bố "${title}": ${picked.length}/${approved.length} câu từ ngân hàng, 30 phút, thí sinh: ${preview.candidateCount ?? '?'}`);

    // ── 3. SINH VIÊN làm bài ────────────────────────────────────────────────
    for (const [index, student] of studentIds.entries()) {
      const skill = 0.35 + 0.6 * ((index * 7) % STUDENTS) / (STUDENTS - 1); // 35%…95% xác suất chọn đúng
      const sv = await login(student.email, student.email);
      const attempt = (await call(sv, 'POST', `/exams/${exam.id}/attempts`)).data;
      const optionIds = attempt.questions.flatMap((q: any) => q.options.map((o: any) => o.id));
      const correct = new Set((await prisma.examQuestionOption.findMany({ where: { id: { in: optionIds }, isCorrect: true }, select: { id: true } })).map((o) => o.id));
      for (const q of attempt.questions) {
        const right = q.options.find((o: any) => correct.has(o.id));
        const wrong = q.options.filter((o: any) => !correct.has(o.id));
        const choice = Math.random() < skill ? right : wrong[Math.floor(Math.random() * wrong.length)];
        await call(sv, 'PUT', `/attempts/${attempt.attempt_id}/answers/${q.attempt_question_id}`, { selected_option_id: choice.id, revision: 1, flagged: false });
        await call(sv, 'POST', `/attempts/${attempt.attempt_id}/questions/${q.attempt_question_id}/time`, { seconds: 15 + Math.floor(Math.random() * 45) });
      }
      await call(sv, 'POST', `/attempts/${attempt.attempt_id}/submit`);
      console.log(`[SV] ${student.name.padEnd(18)} đã nộp bài`);
    }

    // ── 4. GIẢNG VIÊN đóng kỳ, công bố điểm, xem điểm ───────────────────────
    await call(gv, 'POST', `/exams/${exam.id}/lifecycle`, { action: 'DRAIN', reason: 'Tất cả sinh viên đã nộp bài' });
    await call(gv, 'POST', `/exams/${exam.id}/publish-results`, { showScore: true, showAnswers: false, showExplanations: false });
    const report = (await call(gv, 'GET', `/exams/${exam.id}/attempts?limit=100`)).data;
    const stats = (await call(gv, 'GET', `/exams/${exam.id}/statistics`)).data;
    console.log(`\n[GV] Bảng điểm — ${title}`);
    console.log('Sinh viên            Email                        Đúng   Điểm  Trạng thái');
    for (const row of [...report.items].sort((a: any, b: any) => Number(b.score) - Number(a.score)))
      console.log(`${row.student.displayName.padEnd(20)} ${row.student.email.padEnd(28)} ${String(row.correctCount).padStart(2)}/${QUESTIONS}  ${Number(row.score).toFixed(2).padStart(5)}  ${row.status}`);
    const scores = report.items.map((r: any) => Number(r.score));
    console.log(`\nSố bài: ${scores.length} | TB: ${(scores.reduce((a: number, b: number) => a + b, 0) / scores.length).toFixed(2)} | Cao nhất: ${Math.max(...scores).toFixed(2)} | Thấp nhất: ${Math.min(...scores).toFixed(2)}`);
    console.log('Thống kê API (rút gọn):', JSON.stringify(Object.fromEntries(Object.entries(stats).filter(([, v]) => typeof v !== 'object'))));
    console.log(`EXAM_ID=${exam.id}`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
