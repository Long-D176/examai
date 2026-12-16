import { test, expect, request as playwrightRequest, type APIRequestContext } from '@playwright/test';
import { writeFileSync, mkdirSync } from 'node:fs';
import { adminStory } from './admin-story';
import { password, prefix, userPassword } from './helpers';
import { createStoryExam } from './story';

import { API, ID, declaredRoutes, type Role, type Route } from './routes';

async function call(api: APIRequestContext, route: Route, csrf: string) {
  const url = `${prefix}${route.path.replace(/:\w+/g, ID)}`;
  for (let tries = 0; ; tries++) {
    const response = await api.fetch(url, { method: route.method, headers: csrf ? { 'x-csrf-token': csrf } : {}, data: route.method === 'GET' ? undefined : {} });
    if (response.status() !== 429 || tries > 1) return response;
    await new Promise(resolve => setTimeout(resolve, 61_000));
  }
}

test('X01 ma trận quyền mọi endpoint × khách, SV, GV, Admin và GV khác môn khớp đặc tả @Roles', async ({ request }) => {
  test.setTimeout(400_000);
  const routes = declaredRoutes();
  expect(routes.length).toBeGreaterThan(80);
  const actors: { name: string; role: Role | null; api: APIRequestContext; csrf: string }[] = [];
  for (const [name, role] of [['khách', null], ['sinh viên', 'STUDENT'], ['giảng viên', 'LECTURER'], ['admin', 'TECHNICIAN']] as const) {
    const api = await playwrightRequest.newContext({ baseURL: API });
    let csrf = '';
    if (role) { const r = await api.post(`${prefix}/auth/login`, { data: { email: role === 'TECHNICIAN' ? 'admin@examai.local' : `${role.toLowerCase()}@examai.local`, password } }); expect(r.status()).toBe(201); csrf = (await r.json()).csrfToken; }
    actors.push({ name, role, api, csrf });
  }
  const rows: string[] = ['route | ' + actors.map(a => a.name).join(' | ')];
  const deviations: string[] = [];
  try {
    for (const route of routes) {
      const key = `${route.method} ${route.path}`;
      const cells: string[] = [];
      for (const actor of actors) {
        // Logging out or re-logging in would end the actor's session mid-matrix; those are covered by A02/A05.
        if (actor.role && (key === 'POST /auth/logout' || key === 'POST /auth/login')) { cells.push('skip'); continue; }
        const response = await call(actor.api, route, actor.csrf);
        const status = response.status();
        const message = status === 403 ? String((await response.json().catch(() => ({}))).message ?? '') : '';
        cells.push(String(status));
        if (route.roles === 'OWNER_SITE') {
          if (status < 400 || status >= 500) deviations.push(`${key} ${actor.name}: route site Admin phải từ chối phiên app, nhận ${status}`);
          continue;
        }
        const allowed = route.roles === 'PUBLIC' || (actor.role !== null && (route.roles === 'AUTH' || route.roles.includes(actor.role)));
        if (status >= 500) deviations.push(`${key} ${actor.name}: ${status}`);
        else if (route.roles !== 'PUBLIC' && !actor.role) { if (status !== 401) deviations.push(`${key} khách: mong 401, nhận ${status}`); }
        else if (!allowed) { if (status !== 403 || message !== 'Không có quyền truy cập') deviations.push(`${key} ${actor.name}: mong 403 do vai trò, nhận ${status} ${message}`); }
        else if (status === 401 || message === 'Không có quyền truy cập') deviations.push(`${key} ${actor.name}: được phép theo @Roles nhưng nhận ${status}`);
      }
      rows.push(`${key} [${typeof route.roles === 'string' ? route.roles : route.roles.join(',')}] | ${cells.join(' | ')}`);
    }
  } finally { for (const actor of actors) await actor.api.dispose(); }
  mkdirSync('docs/qa100/evidence', { recursive: true });
  writeFileSync('docs/qa100/evidence/x01-permission-matrix.txt', rows.join('\n') + '\n');
  expect(deviations).toEqual([]);

  // Lecturer of another subject versus the owner's real resources: never a 2xx.
  const exam = await createStoryExam(request, 'QA100 X01 tài nguyên của GV');
  const owner = await playwrightRequest.newContext({ baseURL: API });
  const ownerLogin = await owner.post(`${prefix}/auth/login`, { data: { email: 'lecturer@examai.local', password } });
  const ownerCsrf = (await ownerLogin.json()).csrfToken;
  const questionId = (await (await owner.get(`${prefix}/exams/${exam.id}`)).json()).questions[0].sourceQuestionId
    ?? (await (await owner.get(`${prefix}/questions?status=APPROVED&limit=1`)).json()).items[0].id;
  const story = await adminStory(request, 'x01');
  const other = await playwrightRequest.newContext({ baseURL: API });
  const otherLogin = await other.post(`${prefix}/auth/login`, { data: { email: story.lecturer.email, password: userPassword } });
  const csrf = (await otherLogin.json()).csrfToken;
  const probes: [string, string, object?][] = [
    ['GET', `/exams/${exam.id}`], ['PATCH', `/exams/${exam.id}`, { expectedUpdatedAt: exam.updatedAt, title: 'X01 chiếm quyền', subjectId: exam.subjectId, semesterId: exam.semesterId, type: 'CLASS_BASED', mode: 'ASYNCHRONOUS', opensAt: exam.opensAt, closesAt: exam.closesAt, durationSeconds: 900, maxAttempts: 1 }], ['POST', `/exams/${exam.id}/lifecycle`, { action: 'PAUSE', reason: 'X01 thử thao tác trái phép' }],
    ['DELETE', `/exams/${exam.id}/draft`], ['GET', `/exams/${exam.id}/attempts`], ['GET', `/exams/${exam.id}/statistics`], ['GET', `/exams/${exam.id}/question-times`],
    ['POST', `/exams/${exam.id}/publish-results`, { showScore: true, showAnswers: true, showExplanations: true }], ['GET', `/exams/${exam.id}/candidates`], ['GET', `/exams/${exam.id}/events`],
    ['GET', `/questions/${questionId}`], ['GET', `/questions/${questionId}/similar`], ['POST', `/questions/${questionId}/archive`],
  ];
  try {
    for (const [method, url, data] of probes) {
      const denied = await other.fetch(`${prefix}${url}`, { method, headers: { 'x-csrf-token': csrf }, data: data ?? (method === 'GET' ? undefined : {}) });
      expect([403, 404], `GV khác môn ${method} ${url}`).toContain(denied.status());
    }
    expect((await owner.get(`${prefix}/exams/${exam.id}/statistics`, { headers: { 'x-csrf-token': ownerCsrf } })).status()).toBe(200);
  } finally { await other.dispose(); await owner.dispose(); }
});
