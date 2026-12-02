import { test, expect, type Browser, type Page } from '@playwright/test';
import { PrismaClient } from '@prisma/client';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { completion, isDistractorCheck, isSelfCheck, NOT_SUPPORTED, startFakeOpenAi } from '../../apps/worker/src/fake-openai';
import { createWorker } from '../../apps/worker/src/worker';
import { startExtraApi } from './extra-api';
import { authenticate, login, password, prefix } from './helpers';
import { assertTestDatabase } from './safety';
import { createStoryExam } from './story';
import { startWorker, stopWorker } from './worker-control';

const OLLAMA = 'http://127.0.0.1:11434/v1';
const MODEL = process.env.QA100_OLLAMA_MODEL ?? 'qwen3:4b-instruct-2507-q4_K_M';
const PAGES = [
  'Giao thức DNS phân giải tên miền thành địa chỉ IP. Khi người dùng nhập một tên miền, máy khách gửi truy vấn tới máy chủ DNS đệ quy, máy chủ này lần lượt hỏi máy chủ gốc, máy chủ tên miền cấp cao và máy chủ có thẩm quyền.',
  'Bản ghi A ánh xạ tên miền tới địa chỉ IPv4, còn bản ghi AAAA ánh xạ tới địa chỉ IPv6. Bản ghi MX chỉ định máy chủ nhận thư điện tử của tên miền. Mỗi bản ghi có giá trị TTL quy định thời gian được lưu trong bộ nhớ đệm.',
  'Bộ nhớ đệm DNS giúp giảm thời gian phân giải và giảm tải cho máy chủ. Khi TTL hết hạn, bản ghi bị xoá khỏi bộ nhớ đệm và máy khách phải truy vấn lại. Tấn công đầu độc bộ nhớ đệm chèn bản ghi giả để chuyển hướng người dùng.',
];

async function makePdf(browser: Browser, name: string, pages = PAGES) {
  const page = await browser.newPage();
  await page.setContent(`<html><body style="font-family: Arial, sans-serif; font-size: 14px">${pages.map((p, i) => `<section style="${i ? 'page-break-before: always;' : ''}"><h2>Trang ${i + 1}</h2><p>${p}</p></section>`).join('')}</body></html>`);
  mkdirSync('test-results/qa100/fixtures', { recursive: true });
  const path = `test-results/qa100/fixtures/${name}-${Date.now()}.pdf`;
  await page.pdf({ path, format: 'A4' });
  await page.close();
  return path;
}

async function dataTransfer(page: Page, files: { name: string; type: string; base64: string }[]) {
  return page.evaluateHandle((items) => {
    const transfer = new DataTransfer();
    for (const item of items) transfer.items.add(new File([Uint8Array.from(atob(item.base64), c => c.charCodeAt(0))], item.name, { type: item.type }));
    return transfer;
  }, files);
}

async function seedSubjectId() {
  assertTestDatabase();
  const db = new PrismaClient();
  try { return (await db.courseSection.findUniqueOrThrow({ where: { code: 'DEMO-CS-01' } })).subjectId; } finally { await db.$disconnect(); }
}

test('I01 tải PDF bằng chọn tệp và kéo thả, từ chối tệp không phải PDF, nhiều tệp và quá cỡ', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const pdfPath = await makePdf(browser, 'i01');
  const pdf = { name: 'tai-lieu-i01.pdf', type: 'application/pdf', base64: readFileSync(pdfPath).toString('base64') };
  await login(page, 'lecturer@examai.local');
  await page.goto('/lecturer/ai-questions');
  const zone = page.locator('label.pdf-upload');
  const input = page.locator('input[type="file"][accept=".pdf,.docx,.xlsx,.csv,.txt,.md"]');
  // Choose file.
  await input.setInputFiles(pdfPath);
  await expect(page.getByText(/Trạng thái tài liệu: Sẵn sàng/)).toBeVisible({ timeout: 30_000 });
  // Drag and drop: non-PDF, two files, then one PDF.
  const dragging = await dataTransfer(page, [pdf]);
  await zone.dispatchEvent('dragenter', { dataTransfer: dragging });
  await expect(zone).toHaveClass(/is-dragging/);
  await zone.dispatchEvent('dragleave', { dataTransfer: dragging });
  await zone.dispatchEvent('drop', { dataTransfer: await dataTransfer(page, [{ name: 'anh.png', type: 'image/png', base64: Buffer.from('không phải tài liệu').toString('base64') }]) });
  await expect(page.getByText('Định dạng không hỗ trợ, chỉ nhận PDF, Word (.docx), Excel (.xlsx), CSV, TXT hoặc Markdown.')).toBeVisible();
  await zone.dispatchEvent('drop', { dataTransfer: await dataTransfer(page, [pdf, { ...pdf, name: 'khac.pdf' }]) });
  await expect(page.getByText('Vui lòng chỉ chọn một tệp tài liệu.')).toBeVisible();
  await zone.dispatchEvent('drop', { dataTransfer: await dataTransfer(page, [pdf]) });
  await expect(zone).toContainText('tai-lieu-i01.pdf');
  await expect(page.getByText(/Trạng thái tài liệu: Sẵn sàng/)).toBeVisible({ timeout: 30_000 });
  // A renamed text file is refused by the server's content sniffing.
  const lecturer = await authenticate(page.request, 'lecturer');
  const fake = await page.request.post(`${prefix}/knowledge/documents`, { headers: lecturer.headers, multipart: { file: { name: 'gia.pdf', mimeType: 'application/pdf', buffer: Buffer.from('đây không phải PDF') } } });
  expect(fake.status()).toBe(400);
  expect((await fake.json()).message).toBe('Tệp .pdf không đúng định dạng PDF');
  // Oversized PDF: refused with a Vietnamese message in the page.
  await page.reload();
  await input.setInputFiles({ name: 'qua-co.pdf', mimeType: 'application/pdf', buffer: Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(10_485_760 + 4096, 0x20)]) });
  await expect(page.getByText(/vượt quá giới hạn|quá lớn|tối đa 10 MB/i).first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText(/File too large/i)).toHaveCount(0);
  await page.screenshot({ path: 'test-results/qa100/screenshots/i01-upload.png', fullPage: true });
});

test('I02 job mock có trạng thái, ứng viên, cảnh báo gần trùng, nhãn DEMO · MOCK và chấp nhận chỉ tạo PENDING', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const pdfPath = await makePdf(browser, 'i02');
  await login(page, 'lecturer@examai.local');
  const run = async () => {
    await page.goto('/lecturer/ai-questions');
    await page.locator('input[type="file"][accept=".pdf,.docx,.xlsx,.csv,.txt,.md"]').setInputFiles(pdfPath);
    await expect(page.getByText(/Trạng thái tài liệu: Sẵn sàng/)).toBeVisible({ timeout: 30_000 });
    await page.locator('input[name="count"]').fill('3');
    await page.getByRole('button', { name: /Tạo câu hỏi bằng AI/ }).click();
    await expect(page).toHaveURL(/job=/);
    const jobId = new URL(page.url()).searchParams.get('job')!;
    await expect(page.locator('.candidate-card')).toHaveCount(3, { timeout: 30_000 });
    await expect(page.locator('.section-heading')).toContainText('DEMO · MOCK');
    await expect(page.locator('.section-heading')).toContainText('Hoàn thành');
    return jobId;
  };
  const firstJob = await run();
  const job = await (await page.request.get(`${prefix}/ai/jobs/${firstJob}`)).json();
  expect(job).toMatchObject({ isMock: true, status: 'SUCCEEDED' });
  expect(job.candidates).toHaveLength(3);
  const card = page.locator('.candidate-card').first();
  page.once('dialog', dialog => void dialog.accept());
  await card.getByRole('button', { name: 'Đưa vào ngân hàng chờ duyệt' }).click();
  await expect(page.getByText('Câu đang chờ duyệt trong ngân hàng.').first()).toBeVisible();
  const accepted = (await (await page.request.get(`${prefix}/ai/jobs/${firstJob}`)).json()).candidates.find((c: { status: string }) => c.status === 'ACCEPTED');
  assertTestDatabase();
  const db = new PrismaClient();
  try {
    const question = await db.question.findUniqueOrThrow({ where: { id: accepted.acceptedQuestionId } });
    expect(question.status).toBe('PENDING');
    expect(question.sourceType).toBe('ai-generated');
  } finally { await db.$disconnect(); }
  // Second identical mock job: the accepted stem is now in the bank, so candidate 1 carries a near-duplicate warning.
  await run();
  const warned = page.locator('.candidate-card').filter({ hasText: (accepted.payload.question as string) }).first();
  await expect(warned.locator('.status-badge.warning')).toBeVisible();
  await page.screenshot({ path: 'test-results/qa100/screenshots/i02-mock-job.png', fullPage: true });
});

test.describe.serial('AI provider thật', () => {
  let extra: Awaited<ReturnType<typeof startExtraApi>>;
  let csrf = '';
  test.beforeAll(async () => {
    test.setTimeout(120_000);
    // Jobs created through this API carry provider openai_compatible; the suite's mock worker is stopped while they run.
    extra = await startExtraApi(3009, { QA100_AI_PROVIDER: 'openai_compatible', QA100_AI_MODEL: MODEL, QA100_AI_BASE_URL: OLLAMA });
    csrf = (await (await extra.api.post(`${prefix}/auth/login`, { data: { email: 'lecturer@examai.local', password } })).json()).csrfToken;
    stopWorker();
  });
  test.afterAll(async () => { await startWorker(); await extra?.stop(); });

  async function newJob(browser: Browser, count: number, pages = PAGES) {
    const pdfPath = await makePdf(browser, 'ai-real', pages);
    const upload = await extra.api.post(`${prefix}/knowledge/documents`, { headers: { 'x-csrf-token': csrf }, multipart: { file: { name: 'dns.pdf', mimeType: 'application/pdf', buffer: readFileSync(pdfPath) } } });
    expect(upload.status()).toBe(201);
    const doc = await upload.json();
    await expect.poll(async () => (await (await extra.api.get(`${prefix}/knowledge/documents/${doc.id}`)).json()).status, { timeout: 60_000 }).toBe('READY');
    const created = await extra.api.post(`${prefix}/ai/jobs`, { headers: { 'x-csrf-token': csrf }, data: { subjectId: await seedSubjectId(), difficulty: 'MEDIUM', count, documentIds: [doc.id] } });
    expect(created.status()).toBe(202);
    return (await created.json()).id as string;
  }

  test('I04 AI lỗi: endpoint chết FAILED rõ ràng và thi vẫn chạy, endpoint ngoài bị chặn, worker restart không sinh trùng', async ({ page, browser, request }) => {
    test.setTimeout(240_000);
    assertTestDatabase();
    const prisma = new PrismaClient();
    try {
      // 1. Dead endpoint (closed port): FAILED with a clear code while a student completes an exam.
      const exam = await createStoryExam(request, 'QA100 I04 thi khi AI lỗi');
      const deadJob = await newJob(browser, 2);
      const dead = createWorker({ prisma, env: { AI_PROVIDER: 'openai_compatible', AI_BASE_URL: 'http://127.0.0.1:9/v1', AI_MODEL: MODEL, AI_REQUEST_TIMEOUT_MS: '5000' }, log: () => undefined });
      const running = dead.aiTick(deadJob);
      const student = await authenticate(request, 'student');
      const attempt = await (await request.post(`${prefix}/exams/${exam.id}/attempts`, { headers: student.headers })).json();
      const q = attempt.questions[0];
      expect((await request.put(`${prefix}/attempts/${attempt.attempt_id}/answers/${q.attempt_question_id}`, { headers: student.headers, data: { revision: 1, flagged: false, selected_option_id: q.options[0].id } })).status()).toBe(200);
      expect((await request.post(`${prefix}/attempts/${attempt.attempt_id}/submit`, { headers: student.headers })).status()).toBe(201);
      await running; await dead.shutdown(1000);
      const failed = await prisma.aiGenerationJob.findUniqueOrThrow({ where: { id: deadJob } });
      expect(failed.status).toBe('FAILED');
      expect(failed.errorCode).toBe('PROVIDER_UNREACHABLE');
      await login(page, 'lecturer@examai.local');
      await page.goto(`/lecturer/ai-questions?job=${deadJob}`);
      await expect(page.locator('.notice.error, [class*="notice"][class*="error"]').first()).toContainText(failed.errorCode!);

      // 2. Remote endpoint is refused before any network call.
      const remoteJob = await newJob(browser, 1);
      const remote = createWorker({ prisma, env: { AI_PROVIDER: 'openai_compatible', AI_BASE_URL: 'https://api.openai.com/v1', AI_MODEL: MODEL, AI_ALLOW_REMOTE: 'false' }, log: () => undefined });
      await remote.aiTick(remoteJob); await remote.shutdown(1000);
      expect(await prisma.aiGenerationJob.findUniqueOrThrow({ where: { id: remoteJob } })).toMatchObject({ status: 'FAILED', errorCode: 'REMOTE_ENDPOINT_NOT_ALLOWED' });

      // 3. Worker restarted mid-job resumes without duplicating slots or questions.
      const stems = ['Bản ghi nào ánh xạ tên miền tới địa chỉ IPv4?', 'Bản ghi nào chỉ định máy chủ nhận thư điện tử?', 'Giá trị nào quy định thời gian lưu bản ghi trong bộ nhớ đệm?'];
      let n = 0;
      const fake = await startFakeOpenAi((body) => {
        if (isDistractorCheck(body)) return { body: NOT_SUPPORTED };
        if (isSelfCheck(body)) return { body: completion(JSON.stringify({ answer: 'A', evidence: 'Bản ghi A ánh xạ tên miền tới địa chỉ IPv4' })) };
        const stem = stems[n++ % stems.length];
        return { delayMs: 1500, body: completion(JSON.stringify({ question: stem, options: ['Bản ghi A', 'Bản ghi MX', 'Giá trị TTL', 'Bản ghi CNAME'].map((o, i, all) => all[(i + stems.indexOf(stem)) % 4]), answer: 'A', explanation: 'Theo tài liệu nguồn.' })) };
      });
      const resumeJob = await newJob(browser, 3);
      const env = { AI_PROVIDER: 'openai_compatible', AI_BASE_URL: fake.baseUrl, AI_MODEL: MODEL, AI_SLOT_CONCURRENCY: '1', AI_REQUEST_TIMEOUT_MS: '30000' };
      const first = createWorker({ prisma, env, log: () => undefined });
      const tick = first.aiTick(resumeJob);
      await expect.poll(() => prisma.aiGeneratedCandidate.count({ where: { jobId: resumeJob } }), { timeout: 60_000 }).toBeGreaterThan(0);
      await first.shutdown(5000); await tick.catch(() => undefined);
      const mid = await prisma.aiGenerationJob.findUniqueOrThrow({ where: { id: resumeJob } });
      expect(['PENDING', 'RUNNING']).toContain(mid.status);
      if (mid.status === 'RUNNING') await prisma.aiGenerationJob.update({ where: { id: resumeJob }, data: { leaseUntil: new Date(Date.now() - 1000) } });
      const second = createWorker({ prisma, env, log: () => undefined });
      await second.aiTick(resumeJob); await second.shutdown(1000);
      await fake.close();
      const done = await prisma.aiGenerationJob.findUniqueOrThrow({ where: { id: resumeJob }, include: { candidates: true } });
      expect(done.status).toBe('SUCCEEDED');
      const slots = done.candidates.map(c => c.slot);
      expect(new Set(slots).size).toBe(slots.length);
      expect(slots.sort()).toEqual([0, 1, 2]);
      expect(new Set(done.candidates.map(c => (c.payload as { question: string }).question)).size).toBe(3);
    } finally { await prisma.$disconnect(); }
  });

  test('I03 @slow model Ollama cục bộ sinh 5 câu, ghi thời lượng và tự đánh giá từng câu', async ({ browser }) => {
    test.setTimeout(30 * 60_000);
    const tags = await fetch('http://127.0.0.1:11434/api/tags').then(r => r.json()).catch(() => null);
    expect(tags?.models?.some((m: { name: string }) => m.name === MODEL), `Ollama cần model ${MODEL}`).toBe(true);
    assertTestDatabase();
    const prisma = new PrismaClient();
    const worker = createWorker({ prisma, env: { AI_PROVIDER: 'openai_compatible', AI_BASE_URL: OLLAMA, AI_MODEL: MODEL, AI_REQUEST_TIMEOUT_MS: '300000' }, log: () => undefined });
    try {
      const jobId = await newJob(browser, 5);
      const started = Date.now();
      await worker.aiTick(jobId);
      const job = await prisma.aiGenerationJob.findUniqueOrThrow({ where: { id: jobId }, include: { candidates: { orderBy: { slot: 'asc' } } } });
      const stats = job.stats as { durationMs: number; valid: number; stored: number; requested: number };
      const report = {
        model: MODEL, status: job.status, errorCode: job.errorCode, wallMs: Date.now() - started, durationMs: stats?.durationMs, valid: stats?.valid, stored: stats?.stored,
        candidates: job.candidates.map(c => { const meta = c.generationMeta as { latencyMs?: number; selfCheck?: unknown; attempts?: number }; return { slot: c.slot, question: (c.payload as { question?: string }).question, valid: c.validationErrors === null, errors: c.validationErrors, latencyMs: meta?.latencyMs, attempts: meta?.attempts, selfCheck: meta?.selfCheck }; }),
      };
      mkdirSync('docs/qa100/evidence', { recursive: true });
      writeFileSync('docs/qa100/evidence/i03-ollama-job.json', JSON.stringify(report, null, 2));
      expect(job.status).toBe('SUCCEEDED');
      expect(stats.durationMs).toBeGreaterThan(0);
      expect(job.candidates.length).toBe(5);
      for (const c of report.candidates) { expect(c.latencyMs).toBeGreaterThan(0); if (c.valid) expect(c.selfCheck).not.toBeNull(); }
    } finally { await worker.shutdown(1000); await prisma.$disconnect(); }
  });
});
