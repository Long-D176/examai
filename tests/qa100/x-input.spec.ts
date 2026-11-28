import { test, expect, request as playwrightRequest } from '@playwright/test';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { adminStory } from './admin-story';
import { authenticate, login, password, prefix, userPassword } from './helpers';
import { API, declaredRoutes } from './routes';
import { createStoryExam } from './story';

const LEAK = /\bat [\w.<>]+ \(|node_modules|\.ts:\d+|prisma\.|PrismaClient|SELECT |INSERT |UPDATE "|syntax error|stack/i;

test('X02 CORS chặn origin lạ, giới hạn kích thước JSON, upload và số dòng import', async ({ request }) => {
  test.setTimeout(120_000);
  const api = await playwrightRequest.newContext({ baseURL: API });
  try {
    const evil = await api.fetch(`${prefix}/auth/me`, { method: 'OPTIONS', headers: { Origin: 'https://evil.example', 'Access-Control-Request-Method': 'GET' } });
    // The API answers with its single configured origin, never the caller's or '*', so the browser refuses the response.
    expect(evil.headers()['access-control-allow-origin']).not.toBe('https://evil.example');
    expect(evil.headers()['access-control-allow-origin']).not.toBe('*');
    const good = await api.fetch(`${prefix}/auth/me`, { method: 'OPTIONS', headers: { Origin: 'http://127.0.0.1:5180', 'Access-Control-Request-Method': 'GET' } });
    expect(good.headers()['access-control-allow-origin']).toBe('http://127.0.0.1:5180');
    expect(good.headers()['access-control-allow-credentials']).toBe('true');
    const simple = await api.get(`${prefix}/health/live`, { headers: { Origin: 'https://evil.example' } });
    expect(simple.headers()['access-control-allow-origin']).not.toBe('https://evil.example');
  } finally { await api.dispose(); }

  const lecturer = await authenticate(request, 'lecturer');
  const huge = await request.post(`${prefix}/questions`, { headers: lecturer.headers, data: { content: 'x'.repeat(300_000) } });
  expect(huge.status()).toBe(413);
  expect((await huge.json()).message).toBe('Dữ liệu gửi lên vượt quá giới hạn cho phép');
  const pdf = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(10_485_760 + 1024, 0x20)]);
  const upload = await request.post(`${prefix}/knowledge/documents`, { headers: lecturer.headers, multipart: { file: { name: 'qua-co.pdf', mimeType: 'application/pdf', buffer: pdf } } });
  expect(upload.status()).toBe(413);
  const header = 'question,option_A,option_B,option_C,option_D,correct_answer,source,external_id,license,difficulty';
  const rows = Array.from({ length: 5001 }, (_, n) => `"Câu X02 số ${n} có nội dung gì?","A${n}","B${n}","C${n}","D${n}","0","qa100-x02","x02-${n}","CC0","EASY"`);
  const tooMany = await request.post(`${prefix}/imports/preview`, { headers: lecturer.headers, multipart: { file: { name: 'qua-nhieu.csv', mimeType: 'text/csv', buffer: Buffer.from([header, ...rows].join('\r\n')) } } });
  expect(tooMany.status()).toBe(400);
  expect((await tooMany.json()).message).toBe('Tệp vượt quá 5000 dòng');
  const exact = await request.post(`${prefix}/imports/preview`, { headers: lecturer.headers, multipart: { file: { name: 'du-5000.csv', mimeType: 'text/csv', buffer: Buffer.from([header, ...rows.slice(0, 5000)].join('\r\n')) } } });
  expect(exact.status()).not.toBe(400);
});

test('X03 HTML và script trong câu hỏi, tên người dùng và lý do từ chối hiển thị dạng chữ ở mọi màn hình', async ({ page, request }) => {
  test.setTimeout(150_000);
  const payload = (where: string) => `<img src=x onerror="window.__xss='${where}'"><script>window.__xss='${where}'</script>`;
  const story = await adminStory(request, 'x03');
  const student = story.students[0];
  const evilName = `${payload('name')} SV X03`;
  expect((await request.patch(`${prefix}/users/${student.id}`, { headers: story.headers, data: { displayName: evilName } })).status()).toBe(200);
  const stems = [
    `${payload('stem0')} Câu X03 số 0 hỏi giá trị nào?`,
    'Thủ đô của nước Pháp là thành phố nào trong danh sách sau đây hiện nay?',
    'Nước sôi ở bao nhiêu độ C khi đặt dưới áp suất khí quyển tiêu chuẩn?',
  ];
  const exam = await createStoryExam(request, `QA100 X03 <b onmouseover="window.__xss='title'">tiêu đề</b>`, 1, [1, 2, 3], {}, stems);
  const lecturer = await authenticate(request, 'lecturer');
  const created = await (await request.post(`${prefix}/questions`, { headers: lecturer.headers, data: { subjectId: exam.subjectId, content: `X03 câu bị từ chối ${story.stamp}?`, difficulty: 'EASY',
    options: ['Một', 'Hai', 'Ba', 'Bốn'].map((t, j) => ({ content: j === 1 ? payload('option') : t, isCorrect: j === 0 })) } })).json();
  expect((await request.post(`${prefix}/questions/${created.id}/submit-review`, { headers: lecturer.headers })).status()).toBe(201);
  expect((await request.post(`${prefix}/questions/${created.id}/reject`, { headers: lecturer.headers, data: { reason: payload('reason'), version: created.version } })).status()).toBe(201);
  const checks: [string, string, string][] = [
    ['lecturer@examai.local', '/lecturer/questions', 'Câu X03 số 0'],
    ['lecturer@examai.local', `/lecturer/exams/${exam.id}`, 'tiêu đề'],
    [student.email, '/student/profile?tab=info', 'SV X03'],
  ];
  const visit = async (email: string, url: string, text: string) => {
    await login(page, email, email.endsWith('@examai.local') ? password : userPassword);
    await page.goto(url);
    await expect(page.getByText(text).first()).toBeVisible();
    expect(await page.evaluate(() => (window as unknown as { __xss?: string }).__xss)).toBeUndefined();
    expect(await page.locator('img[src="x"], main script').count()).toBe(0);
  };
  for (const [email, url, text] of checks) await visit(email, url, text);
  await login(page, 'admin@examai.local');
  await page.goto('/admin/users');
  await page.getByLabel('Tìm theo họ tên hoặc email').fill(student.email);
  await expect(page.getByText('SV X03').first()).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { __xss?: string }).__xss)).toBeUndefined();
  expect(await page.locator('img[src="x"]').count()).toBe(0);
  // The literal markup is shown as text in the question bank, including the rejection reason.
  await login(page, 'lecturer@examai.local');
  await page.goto('/lecturer/questions');
  await page.getByLabel('Tìm câu hỏi theo nội dung').fill(`X03 câu bị từ chối ${story.stamp}`);
  await page.locator('.question-summary').first().click();
  await expect(page.getByRole('region', { name: 'Lý do từ chối' })).toContainText(`<img src=x onerror="window.__xss='reason'">`);
  await expect(page.locator('.question-detail-options')).toContainText(`<script>window.__xss='option'</script>`);
  expect(await page.evaluate(() => (window as unknown as { __xss?: string }).__xss)).toBeUndefined();
  // Student attempt room renders stems as text.
  await login(page, 'student@examai.local');
  await page.goto(`/student/exams/${exam.id}`);
  await page.locator('.preflight-check input').check();
  await page.getByRole('button', { name: 'Bắt đầu làm bài' }).click();
  await expect(page).toHaveURL(/\/student\/attempts\//);
  await expect(page.getByText(/Câu X03 số 0 hỏi giá trị nào\?|Thủ đô của nước Pháp|Nước sôi ở bao nhiêu/).first()).toBeVisible();
  for (let n = 0; n < 3 && !(await page.getByText('Câu X03 số 0 hỏi giá trị nào?').isVisible()); n++) await page.getByRole('button', { name: /Câu tiếp/ }).click();
  await expect(page.getByText(`<script>window.__xss='stem0'</script>`, { exact: false }).first()).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { __xss?: string }).__xss)).toBeUndefined();
  await page.screenshot({ path: 'test-results/qa100/screenshots/x03-attempt-room.png' });
});

test('X04 đầu vào dị thường trên mọi endpoint và form chính trả 4xx, không có 500', async ({ request }) => {
  test.setTimeout(300_000);
  const failures: string[] = [];
  const admin = await playwrightRequest.newContext({ baseURL: API });
  const lecturer = await playwrightRequest.newContext({ baseURL: API });
  const student = await playwrightRequest.newContext({ baseURL: API });
  const csrf: Record<string, string> = {};
  for (const [name, ctx] of [['admin', admin], ['lecturer', lecturer], ['student', student]] as const) csrf[name] = (await (await ctx.post(`${prefix}/auth/login`, { data: { email: `${name}@examai.local`, password } })).json()).csrfToken;
  const pool: Record<string, typeof admin> = { admin, lecturer, student };
  const used: Record<string, number> = { admin: 0, lecturer: 0, student: 0 };
  // The default throttle is 120 requests/minute per session; rotate to a fresh session well before that.
  const ctxFor = async (roles: unknown) => {
    const name = Array.isArray(roles) ? (roles.includes('TECHNICIAN') ? 'admin' : roles.includes('LECTURER') ? 'lecturer' : 'student') : 'admin';
    if (++used[name] % 90 === 0) {
      const fresh = await playwrightRequest.newContext({ baseURL: API });
      csrf[name] = (await (await fresh.post(`${prefix}/auth/login`, { data: { email: `${name}@examai.local`, password } })).json()).csrfToken;
      await pool[name].dispose().catch(() => undefined); pool[name] = fresh;
    }
    return [name, pool[name]] as const;
  };
  const bodies = [{ id: -1, page: -5, limit: 'abc', durationSeconds: -60, maxAttempts: -1, title: 'x'.repeat(20_000), opensAt: 'not-a-date', closesAt: '1970-01-01T00:00:00Z' }, 'raw string'];
  try {
    for (const route of declaredRoutes()) {
      if (route.path === '/auth/logout' || route.path === '/auth/login') continue;
      for (const badId of ['not-a-uuid', "1' OR '1'='1"]) {
        const url = `${prefix}${route.path.replace(/:\w+/g, encodeURIComponent(badId))}?page=-1&limit=999999&from=2026-13-45&search=${'%25'.repeat(300)}`;
        const datas = route.method === 'GET' ? [undefined] : bodies;
        for (const data of datas) {
          const [name, ctx] = await ctxFor(route.roles);
          const response = await ctx.fetch(url, { method: route.method, headers: { 'x-csrf-token': csrf[name], ...(typeof data === 'string' ? { 'content-type': 'application/json' } : {}) }, data: typeof data === 'string' ? '{"broken": ' : data });
          const status = response.status();
          if (status === 429) failures.push(`${route.method} ${route.path} → 429 (throttle)`);
          if (status >= 500) failures.push(`${route.method} ${route.path} id=${badId.slice(0, 12)} → ${status}`);
        }
      }
    }
    // Real resources with inverted dates, negative numbers and very long strings.
    const exam = await createStoryExam(request, 'QA100 X04 dữ liệu dị thường');
    const l = await authenticate(request, 'lecturer');
    const base = { title: 'X04', subjectId: exam.subjectId, semesterId: exam.semesterId, type: 'CLASS_BASED', mode: 'ASYNCHRONOUS', durationSeconds: 900, maxAttempts: 1 };
    for (const data of [
      { ...base, opensAt: new Date(Date.now() + 7_200_000).toISOString(), closesAt: new Date(Date.now() + 3_600_000).toISOString() },
      { ...base, opensAt: new Date().toISOString(), closesAt: new Date(Date.now() + 3_600_000).toISOString(), durationSeconds: -900 },
      { ...base, opensAt: new Date().toISOString(), closesAt: new Date(Date.now() + 3_600_000).toISOString(), maxAttempts: 0 },
      { ...base, opensAt: new Date().toISOString(), closesAt: new Date(Date.now() + 3_600_000).toISOString(), title: 'T'.repeat(5000) },
      { ...base, opensAt: '2026-02-30T25:61:00Z', closesAt: 'tomorrow' },
    ]) {
      const response = await request.post(`${prefix}/exams`, { headers: l.headers, data });
      expect(response.status(), JSON.stringify(data).slice(0, 120)).toBeGreaterThanOrEqual(400);
      expect(response.status()).toBeLessThan(500);
    }
    const s = await authenticate(request, 'student');
    const attempt = await (await request.post(`${prefix}/exams/${exam.id}/attempts`, { headers: s.headers })).json();
    for (const data of [{ revision: -1 }, { revision: 'x', selected_option_id: 'nope' }, { revision: Number.MAX_SAFE_INTEGER * 10, selected_option_id: attempt.questions[0].options[0].id }]) {
      const response = await request.put(`${prefix}/attempts/${attempt.attempt_id}/answers/${attempt.questions[0].attempt_question_id}`, { headers: s.headers, data });
      expect(response.status()).toBeGreaterThanOrEqual(400); expect(response.status()).toBeLessThan(500);
    }
  } finally { for (const ctx of Object.values(pool)) await ctx.dispose().catch(() => undefined); }
  expect(failures).toEqual([]);
});

test('X05 lỗi không lộ stack/SQL và log dịch vụ không chứa mật khẩu, token, cookie hay đáp án', async ({ request }) => {
  test.setTimeout(120_000);
  const logPath = 'test-results/qa100/logs/api.log';
  const offset = existsSync(logPath) ? statSync(logPath).size : 0;
  const secretAnswer = `DapAnBiMat-${Date.now()}`;
  const exam = await createStoryExam(request, 'QA100 X05 log an toàn');
  const login1 = await request.post(`${prefix}/auth/login`, { data: { email: 'student@examai.local', password } });
  const csrf = (await login1.json()).csrfToken as string;
  const session = (await request.storageState()).cookies.find(c => c.name === 'examai_session')!.value;
  const wrong = await request.post(`${prefix}/auth/login`, { data: { email: 'student@examai.local', password: 'SaiMatKhau-X05!' } });
  expect(wrong.status()).toBe(401);
  await authenticate(request, 'student');
  const headers = { 'x-csrf-token': (await (await request.post(`${prefix}/auth/login`, { data: { email: 'student@examai.local', password } })).json()).csrfToken };
  const attempt = await (await request.post(`${prefix}/exams/${exam.id}/attempts`, { headers })).json();
  const q = attempt.questions[0];
  await request.put(`${prefix}/attempts/${attempt.attempt_id}/answers/${q.attempt_question_id}`, { headers, data: { revision: 1, selected_option_id: q.options[0].id } });
  await request.post(`${prefix}/attempts/${attempt.attempt_id}/events`, { headers, data: { clientEventId: crypto.randomUUID(), type: 'BLUR', clientTime: new Date().toISOString(), metadata: { note: secretAnswer } } });
  const lecturer = await authenticate(request, 'lecturer');
  await request.post(`${prefix}/questions`, { headers: lecturer.headers, data: { subjectId: exam.subjectId, content: `X05 ${secretAnswer}?`, difficulty: 'EASY', options: [secretAnswer, 'b2', 'c3', 'd4'].map((t, j) => ({ content: t, isCorrect: j === 0 })) } });

  // Error bodies: malformed id, bad JSON, unknown route, oversized body, validation errors.
  const probes = [
    request.get(`${prefix}/exams/not-a-uuid`), request.get(`${prefix}/khong-ton-tai`),
    request.post(`${prefix}/questions`, { headers: { ...lecturer.headers, 'content-type': 'application/json' }, data: '{"a": ' }),
    request.post(`${prefix}/questions`, { headers: lecturer.headers, data: { content: 1 } }),
    request.put(`${prefix}/attempts/${attempt.attempt_id}/answers/not-a-uuid`, { headers, data: { revision: 1 } }),
  ];
  for (const response of await Promise.all(probes)) {
    const text = await response.text();
    expect(response.status()).toBeGreaterThanOrEqual(400); expect(response.status()).toBeLessThan(500);
    expect(text, text).not.toMatch(LEAK);
    expect(response.headers()['x-powered-by']).toBeUndefined();
  }
  await new Promise(resolve => setTimeout(resolve, 1000));
  const logs = [logPath, 'test-results/qa100/logs/worker.log', 'test-results/qa100/worker.log'].filter(existsSync).map(file => readFileSync(file, 'utf8').slice(file === logPath ? offset : 0)).join('\n');
  for (const secret of [password, 'SaiMatKhau-X05!', session, csrf, headers['x-csrf-token'], secretAnswer]) expect(logs.includes(secret), `log chứa bí mật dài ${secret.length}`).toBe(false);
  expect(logs).not.toMatch(/eyJ[\w-]{10,}\.[\w-]{10,}\./);
});
