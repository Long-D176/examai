import { test, expect, type APIRequestContext } from '@playwright/test';
import { activateCreatedUser } from '../first-password';
import { PrismaClient } from '@prisma/client';
import { authenticate, prefix, password, userPassword } from './helpers';
import { createStoryExam } from './story';
import { assertTestDatabase } from './safety';

async function fixture(request: APIRequestContext) {
  assertTestDatabase();
  const db = new PrismaClient();
  const section = await db.courseSection.findUniqueOrThrow({ where: { code: 'DEMO-CS-01' } });
  await db.$disconnect();
  const { headers } = await authenticate(request, 'lecturer');
  const data = { title: 'QA100 lịch và ma trận', subjectId: section.subjectId, semesterId: section.semesterId,
    type: 'CLASS_BASED', mode: 'ASYNCHRONOUS', opensAt: new Date(Date.now() - 60000).toISOString(),
    closesAt: new Date(Date.now() + 3600000).toISOString(), durationSeconds: 60, maxAttempts: 2 };
  return { section, headers, data };
}

test('E07 xóa nháp, PAUSE RESUME DRAIN FORCE thực thi quyền và giữ deadline', async ({ request }) => {
  const { headers, data } = await fixture(request);
  const created = await request.post(`${prefix}/exams`, { headers, data });
  expect(created.status()).toBe(201); const draft = await created.json();
  const reason = 'Kiểm thử vòng đời QA100';
  expect((await request.post(`${prefix}/exams/${draft.id}/lifecycle`, { headers, data: { action: 'PAUSE', reason } })).status()).toBe(409);
  expect((await request.delete(`${prefix}/exams/${draft.id}`, { headers, data: { reason, confirmation: draft.title } })).status()).toBe(403);
  let admin = await authenticate(request);
  expect((await request.delete(`${prefix}/exams/${draft.id}`, { headers: admin.headers, data: { reason, confirmation: 'Sai tên' } })).status()).toBe(400);
  expect((await request.delete(`${prefix}/exams/${draft.id}`, { headers: admin.headers, data: { reason, confirmation: draft.title } })).status()).toBe(200);
  const exam = await createStoryExam(request, 'QA100 E07 vòng đời', 2);
  let student = await authenticate(request, 'student');
  const start = await request.post(`${prefix}/exams/${exam.id}/attempts`, { headers: student.headers });
  expect(start.status()).toBe(201); const attempt = await start.json();
  expect((await request.post(`${prefix}/exams/${exam.id}/lifecycle`, { headers: student.headers, data: { action: 'FORCE', reason } })).status()).toBe(403);
  const lecturer = await authenticate(request, 'lecturer');
  expect((await request.post(`${prefix}/exams/${exam.id}/lifecycle`, { headers: lecturer.headers, data: { action: 'PAUSE', reason } })).status()).toBe(201);
  let detail = await (await request.get(`${prefix}/exams/${exam.id}`)).json();
  expect(detail.admissionPaused).toBe(true); expect(detail.status).toBe('PUBLISHED');
  expect((await request.post(`${prefix}/exams/${exam.id}/lifecycle`, { headers: lecturer.headers, data: { action: 'RESUME', reason } })).status()).toBe(201);
  detail = await (await request.get(`${prefix}/exams/${exam.id}`)).json();
  expect(detail.admissionPaused).toBe(false); expect(detail.closesAt).toBe(exam.closesAt);
  expect((await request.post(`${prefix}/exams/${exam.id}/lifecycle`, { headers: lecturer.headers, data: { action: 'DRAIN', reason } })).status()).toBe(201);
  assertTestDatabase(); const db = new PrismaClient();
  try {
    const active = await db.attempt.findUniqueOrThrow({ where: { id: attempt.attempt_id } });
    expect(active.status).toBe('IN_PROGRESS');
    expect(active.deadlineAt.toISOString()).toBe(attempt.deadline_at);
    expect((await request.post(`${prefix}/exams/${exam.id}/lifecycle`, { headers: lecturer.headers, data: { action: 'RESUME', reason } })).status()).toBe(409);
    admin = await authenticate(request);
    const forced = await request.post(`${prefix}/exams/${exam.id}/lifecycle`, { headers: admin.headers, data: { action: 'FORCE', reason } });
    expect(forced.status()).toBe(201); expect((await forced.json()).finalized).toBe(1);
    expect((await db.attempt.findUniqueOrThrow({ where: { id: attempt.attempt_id } })).status).toBe('AUTO_SUBMITTED');
    expect((await db.exam.findUniqueOrThrow({ where: { id: exam.id } })).resultsPublishedAt).toBeNull();
    student = await authenticate(request, 'student');
    expect((await request.post(`${prefix}/exams/${exam.id}/attempts`, { headers: student.headers })).status()).toBe(403);
  } finally { await db.$disconnect(); }
});

test('E07 lịch SYNC chỉ admin được đóng, giảng viên khác không thao tác nháp hoặc kỳ đã công bố', async ({ request }) => {
  const source = await createStoryExam(request, 'QA100 E07 nguồn SYNC');
  const { headers, data, section } = await fixture(request);
  const sourceDetail = await (await request.get(`${prefix}/exams/${source.id}`)).json();
  const opensAt = new Date(Date.now() - 60000).toISOString();
  const created = await request.post(`${prefix}/exams`, { headers, data: { ...data, title: 'QA100 E07 SYNC', mode: 'SYNCHRONOUS', maxAttempts: 1, opensAt, closesAt: new Date(Date.parse(opensAt) + 3600000).toISOString(), durationSeconds: 3600 } });
  expect(created.status()).toBe(201); const sync = await created.json();
  const scope = await request.put(`${prefix}/exams/${sync.id}/scope`, { headers, data: { sectionIds: [section.id], expectedUpdatedAt: sync.updatedAt } });
  expect(scope.status()).toBe(200);
  expect((await request.put(`${prefix}/exams/${sync.id}/questions`, { headers, data: { expectedUpdatedAt: (await scope.json()).updatedAt, questions: sourceDetail.selections.map((s: { questionId: string }) => ({ questionId: s.questionId, weight: 1 })) } })).status()).toBe(200);
  const preview = await (await request.get(`${prefix}/exams/${sync.id}/publish-preview`)).json();
  expect((await request.post(`${prefix}/exams/${sync.id}/publish`, { headers, data: { previewToken: preview.token, confirmScheduleConflicts: true } })).status()).toBe(201);
  const reason = 'Kiểm quyền lịch đồng thời';
  for (const action of ['PAUSE', 'FORCE', 'DRAIN']) expect((await request.post(`${prefix}/exams/${sync.id}/lifecycle`, { headers, data: { action, reason } })).status()).toBe(403);
  const draftResponse = await request.post(`${prefix}/exams`, { headers, data });
  expect(draftResponse.status()).toBe(201); const draft = await draftResponse.json();
  const admin = await authenticate(request);
  expect((await request.post(`${prefix}/users`, { headers: admin.headers, data: { email: 'e07-other@examai.local', displayName: 'Giảng viên khác E07', role: 'LECTURER', password: `${password}Initial` } })).status()).toBe(201);
  await activateCreatedUser(request, 'e07-other@examai.local', `${password}Initial`, userPassword);
  const otherLogin = await request.post(`${prefix}/auth/login`, { data: { email: 'e07-other@examai.local', password: userPassword } });
  expect(otherLogin.status()).toBe(201); const otherHeaders = { 'x-csrf-token': (await otherLogin.json()).csrfToken };
  expect((await request.post(`${prefix}/exams/${source.id}/lifecycle`, { headers: otherHeaders, data: { action: 'FORCE', reason } })).status()).toBe(403);
  expect((await request.delete(`${prefix}/exams/${draft.id}/draft`, { headers: otherHeaders })).status()).toBe(404);
  const owner = await authenticate(request, 'lecturer');
  expect((await request.delete(`${prefix}/exams/${draft.id}/draft`, { headers: owner.headers })).status()).toBe(200);
  expect((await request.delete(`${prefix}/exams/${sync.id}/draft`, { headers: owner.headers })).status()).toBe(409);
  const administrator = await authenticate(request);
  expect((await request.post(`${prefix}/exams/${sync.id}/lifecycle`, { headers: administrator.headers, data: { action: 'FORCE', reason } })).status()).toBe(201);
});

test('E01 giảng viên tạo CLASS_BASED cho lớp mình, lớp khác và CENTRALIZED trả 403', async ({ request }) => {
  const { data, section } = await fixture(request);
  const admin = await authenticate(request);
  const createdUser = await request.post(`${prefix}/users`, { headers: admin.headers,
    data: { email: 'e01-other@examai.local', displayName: 'Giảng viên khác E01', role: 'LECTURER', password } });
  expect(createdUser.status()).toBe(201); const other = await createdUser.json();
  expect((await request.put(`${prefix}/users/${other.id}/subjects`, { headers: admin.headers, data: { subjectIds: [section.subjectId] } })).status()).toBe(200);
  const createdSection = await request.post(`${prefix}/course-sections`, { headers: admin.headers,
    data: { code: 'QA100-E01', name: 'Lớp giảng viên khác E01', subjectId: section.subjectId, semesterId: section.semesterId, lecturerId: other.id } });
  expect(createdSection.status()).toBe(201); const otherSection = await createdSection.json();
  const lecturer = await authenticate(request, 'lecturer');
  expect((await request.post(`${prefix}/exams`, { headers: lecturer.headers, data: { ...data, type: 'CENTRALIZED' } })).status()).toBe(403);
  const created = await request.post(`${prefix}/exams`, { headers: lecturer.headers, data });
  expect(created.status()).toBe(201); const exam = await created.json();
  const saved = await request.put(`${prefix}/exams/${exam.id}/scope`, { headers: lecturer.headers, data: { sectionIds: [section.id], expectedUpdatedAt: exam.updatedAt } });
  expect(saved.status()).toBe(200);
  expect((await request.put(`${prefix}/exams/${exam.id}/scope`, { headers: lecturer.headers, data: { sectionIds: [otherSection.id], expectedUpdatedAt: (await saved.json()).updatedAt } })).status()).toBe(403);
  const unchanged = await (await request.get(`${prefix}/exams/${exam.id}`)).json();
  expect(unchanged.scopes.map((s: { sectionId: string }) => s.sectionId)).toEqual([section.id]);
});

test('E02 chọn tay và ma trận chỉ nhận APPROVED, không trùng và báo thiếu đúng độ khó', async ({ request }) => {
  const source = await createStoryExam(request, 'QA100 nguồn E02');
  const { headers, data } = await fixture(request);
  const published = await (await request.get(`${prefix}/exams/${source.id}`)).json();
  const created = await request.post(`${prefix}/exams`, { headers, data });
  expect(created.status()).toBe(201); const exam = await created.json();
  const selection = { questionId: published.selections[0].questionId, weight: 2 };
  let expectedUpdatedAt = exam.updatedAt;
  async function edit(path: string, data: object, method: 'PUT' | 'POST' = 'PUT') {
    const response = await request.fetch(`${prefix}/exams/${exam.id}/${path}`, { method, headers, data: { ...data, expectedUpdatedAt } });
    if (response.ok()) expectedUpdatedAt = (await response.json()).updatedAt;
    return response;
  }
  expect((await edit('questions', { questions: [selection, selection] })).status()).toBe(400);
  expect((await edit('questions', { questions: [selection] })).status()).toBe(200);
  expect((await request.post(`${prefix}/questions/${selection.questionId}/archive`, { headers })).status()).toBe(201);
  expect((await edit('questions', { questions: [selection] })).status()).toBe(400);
  expect((await edit('rules', { rules: [{ difficulty: 'HARD', count: 10000, weight: 1 }] })).status()).toBe(200);
  const shortage = await edit('generate', {}, 'POST');
  expect(shortage.status()).toBe(400);
  const details = await shortage.json();
  expect(details.code).toBe('INSUFFICIENT_QUESTIONS');
  expect(details.details.shortages[0]).toMatchObject({ difficulty: 'HARD', requested: 10000 });
  expect(details.details.shortages[0].available).toBeLessThan(10000);
  expect(details.message).toContain('Khó cần 10000, hiện có');
  expect((await edit('rules', { rules: [{ difficulty: 'EASY', count: 2, weight: 3 }] })).status()).toBe(200);
  expect((await edit('generate', {}, 'POST')).status()).toBe(201);
  const final = await (await request.get(`${prefix}/exams/${exam.id}`)).json();
  expect(final.selections).toHaveLength(2);
  expect(new Set(final.selections.map((s: { questionId: string }) => s.questionId)).size).toBe(2);
  for (const s of final.selections) { expect(s.question.status).toBe('APPROVED'); expect(s.question.difficulty).toBe('EASY'); expect(Number(s.weight)).toBe(3); }
});

test('E03 SYNC và ASYNC kiểm cửa sổ, thời lượng và số lượt trên server', async ({ request }) => {
  const { headers, data } = await fixture(request);
  const opensAt = new Date(Date.now() + 60000).toISOString();
  const closesAt = new Date(new Date(opensAt).getTime() + 60000).toISOString();
  for (const variant of [
    { opensAt: closesAt, closesAt: opensAt }, { closesAt: data.opensAt }, { durationSeconds: 59 },
    { maxAttempts: 0 }, { mode: 'SYNCHRONOUS', opensAt, closesAt, maxAttempts: 2 },
    { mode: 'SYNCHRONOUS', opensAt, closesAt, maxAttempts: 1, durationSeconds: 120 },
    { mode: 'ASYNCHRONOUS', opensAt, closesAt },
  ]) expect((await request.post(`${prefix}/exams`, { headers, data: { ...data, ...variant } })).status()).toBe(400);
  for (const variant of [{ mode: 'SYNCHRONOUS', opensAt, closesAt, maxAttempts: 1 }, { mode: 'ASYNCHRONOUS', maxAttempts: 3 }]) {
    const response = await request.post(`${prefix}/exams`, { headers, data: { ...data, ...variant } });
    expect(response.status()).toBe(201); expect(await response.json()).toMatchObject(variant);
  }
});

test('E04 công bố chốt snapshot và candidate, chặn sửa nội dung trọng số lịch phạm vi', async ({ request }) => {
  const source = await createStoryExam(request, 'QA100 E04 bất biến');
  const { headers, data, section } = await fixture(request);
  const before = await (await request.get(`${prefix}/exams/${source.id}`)).json();
  const candidates = await (await request.get(`${prefix}/exams/${source.id}/candidates`)).json();
  expect(before.status).toBe('PUBLISHED'); expect(before.questions).toHaveLength(3); expect(candidates.items.length).toBeGreaterThan(0);
  for (const q of before.questions) { expect(q.options).toHaveLength(4); expect(Number(q.weight)).toBeGreaterThan(0); }
  const expectedUpdatedAt = before.updatedAt;
  const responses = [
    await request.patch(`${prefix}/exams/${source.id}`, { headers, data: { ...data, expectedUpdatedAt, title: 'Sửa trái phép' } }),
    await request.put(`${prefix}/exams/${source.id}/questions`, { headers, data: { expectedUpdatedAt, questions: [{ questionId: before.selections[0].questionId, weight: 99 }] } }),
    await request.put(`${prefix}/exams/${source.id}/rules`, { headers, data: { expectedUpdatedAt, rules: [{ difficulty: 'EASY', count: 1, weight: 99 }] } }),
    await request.put(`${prefix}/exams/${source.id}/scope`, { headers, data: { expectedUpdatedAt, sectionIds: [section.id] } }),
  ];
  for (const response of responses) expect(response.status()).toBe(409);
  const after = await (await request.get(`${prefix}/exams/${source.id}`)).json();
  expect(JSON.stringify(after.questions) === JSON.stringify(before.questions)).toBe(true);
  expect(after.title).toBe(before.title); expect(after.closesAt).toBe(before.closesAt);
  expect(await (await request.get(`${prefix}/exams/${source.id}/candidates`)).json()).toEqual(candidates);
});

test('E05 sửa nguồn và thay đăng ký sau công bố không đổi snapshot hoặc quyền thi', async ({ request }) => {
  const exam = await createStoryExam(request, 'QA100 E05 roster cố định');
  const { section, headers } = await fixture(request);
  const before = await (await request.get(`${prefix}/exams/${exam.id}`)).json();
  const roster = await (await request.get(`${prefix}/exams/${exam.id}/candidates`)).json();
  const id = before.selections[0].questionId;
  const original = before.selections[0].question;
  expect((await request.patch(`${prefix}/questions/${id}`, { headers, data: { version: original.version, subjectId: original.subjectId, difficulty: original.difficulty, options: original.options.map((o: { content: string; isCorrect: boolean }) => ({ content: o.content, isCorrect: o.isCorrect })), content: 'Câu nguồn thay đổi sau thời điểm công bố đề thi?' } })).status()).toBe(200);
  expect((await request.post(`${prefix}/questions/${id}/archive`, { headers })).status()).toBe(201);
  const admin = await authenticate(request);
  const created = await request.post(`${prefix}/users`, { headers: admin.headers, data: { email: 'e05-new@examai.local', displayName: 'Sinh viên thêm sau', role: 'STUDENT', password: `${password}Initial` } });
  expect(created.status()).toBe(201); const newcomer = await created.json();
  const db = new PrismaClient();
  const student = await db.user.findUniqueOrThrow({ where: { email: 'student@examai.local' } });
  await db.$disconnect();
  try {
    for (const data of [{ studentId: student.id, status: 'WITHDRAWN' }, { studentId: newcomer.id, status: 'ENROLLED' }]) {
      expect((await request.put(`${prefix}/course-sections/${section.id}/enrollments`, { headers: admin.headers, data })).status()).toBe(200);
    }
    await authenticate(request, 'lecturer');
    const after = await (await request.get(`${prefix}/exams/${exam.id}`)).json();
    expect(JSON.stringify(before.questions) === JSON.stringify(after.questions)).toBe(true);
    expect(await (await request.get(`${prefix}/exams/${exam.id}/candidates`)).json()).toEqual(roster);
    const enrolledBefore = await authenticate(request, 'student');
    expect((await request.post(`${prefix}/exams/${exam.id}/attempts`, { headers: enrolledBefore.headers })).status()).toBe(201);
    await activateCreatedUser(request, newcomer.email, `${password}Initial`, userPassword);
    const login = await request.post(`${prefix}/auth/login`, { data: { email: newcomer.email, password: userPassword } });
    expect(login.status()).toBe(201);
    const csrf = (await login.json()).csrfToken;
    expect((await request.post(`${prefix}/exams/${exam.id}/attempts`, { headers: { 'x-csrf-token': csrf } })).status()).toBe(403);
  } finally {
    const restore = await authenticate(request);
    expect((await request.put(`${prefix}/course-sections/${section.id}/enrollments`, { headers: restore.headers, data: { studentId: student.id, status: 'ENROLLED', confirmConflicts: true } })).status()).toBe(200);
  }
});

