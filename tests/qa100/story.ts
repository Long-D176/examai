import { expect, type APIRequestContext } from '@playwright/test';
import { PrismaClient } from '@prisma/client';
import { authenticate, prefix } from './helpers';
import { assertTestDatabase } from './safety';

/** Real HTTP authoring, review and publication; DB reads only discover seed IDs. */
export async function createStoryExam(request: APIRequestContext, title: string, maxAttempts = 1, weights = [1, 2, 3], schedule: { opensAt?: string; closesAt?: string; durationSeconds?: number } = {}, contents?: string[], requireFullscreen = false) {
  assertTestDatabase();
  const db = new PrismaClient();
  const section = await db.courseSection.findUniqueOrThrow({ where: { code: 'DEMO-CS-01' } });
  await db.$disconnect();
  const lecturer = await authenticate(request, 'lecturer');
  const questions: { questionId: string; weight: number }[] = [];
  for (let i = 0; i < 3; i++) {
    const response = await request.post(`${prefix}/questions`, { headers: lecturer.headers, data: {
      subjectId: section.subjectId, content: contents?.[i] ?? [
        'Tổng của hai số nguyên mười và một là giá trị nào?',
        'Một năm dương lịch bao gồm bao nhiêu tháng?',
        'Dãy số tự nhiên ngay sau mười hai tiếp tục bằng số nào?',
      ][i],
      explanation: `QA100-private-explanation-${i}`, context: `QA100-private-context-${i}`,
      difficulty: 'EASY', source: 'qa100-synthetic',
      options: [11 + i, 21 + i, 31 + i, 41 + i].map((n, j) => ({ content: String(n), isCorrect: j === 0 })),
    } });
    expect(response.status()).toBe(201);
    const q = await response.json();
    expect((await request.post(`${prefix}/questions/${q.id}/submit-review`, { headers: lecturer.headers })).status()).toBe(201);
    expect((await request.post(`${prefix}/questions/${q.id}/approve`, { headers: lecturer.headers, data: { version: q.version } })).status()).toBe(201);
    questions.push({ questionId: q.id, weight: weights[i] });
  }
  const data = { title, subjectId: section.subjectId, semesterId: section.semesterId, type: 'CLASS_BASED', mode: 'ASYNCHRONOUS',
    opensAt: new Date(Date.now() - 60000).toISOString(), closesAt: new Date(Date.now() + 3600000).toISOString(),
    durationSeconds: 900, maxAttempts, shuffleQuestions: true, shuffleOptions: true, ...schedule };
  const created = await request.post(`${prefix}/exams`, { headers: lecturer.headers, data });
  expect(created.status()).toBe(201);
  const exam = await created.json();
  // Direct API scenarios need the inline question payload. R03 exercises fullscreen review.
  if (!requireFullscreen) {
    const policy = await request.put(`${prefix}/exams/${exam.id}/proctoring`, {
      headers: lecturer.headers, data: { requireFullscreen, expectedUpdatedAt: exam.updatedAt },
    });
    expect(policy.status()).toBe(200);
    exam.updatedAt = (await policy.json()).updatedAt;
  }
  const selection = await request.put(`${prefix}/exams/${exam.id}/questions`, { headers: lecturer.headers, data: { expectedUpdatedAt: exam.updatedAt, questions } });
  expect(selection.status()).toBe(200);
  expect((await request.put(`${prefix}/exams/${exam.id}/scope`, { headers: lecturer.headers, data: { expectedUpdatedAt: (await selection.json()).updatedAt, sectionIds: [section.id] } })).status()).toBe(200);
  const preview = await request.get(`${prefix}/exams/${exam.id}/publish-preview`);
  expect(preview.status(), await preview.text()).toBe(200);
  expect((await request.post(`${prefix}/exams/${exam.id}/publish`, { headers: lecturer.headers, data: { previewToken: (await preview.json()).token, confirmScheduleConflicts: true } })).status()).toBe(201);
  return exam;
}
