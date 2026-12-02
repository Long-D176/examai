import { expect, test } from '@playwright/test';
import { PrismaClient } from '@prisma/client';
import { mkdirSync } from 'node:fs';
import { completion, isDistractorCheck, isSelfCheck, NOT_SUPPORTED, startFakeOpenAi } from '../../apps/worker/src/fake-openai';
import { createWorker } from '../../apps/worker/src/worker';
import { login } from '../e2e/helpers';

/**
 * Giảng viên tải PDF → tạo job AI → worker (provider thật, trong tiến trình) sinh câu →
 * giảng viên xem ứng viên kèm nguồn trang → chấp nhận một câu → câu vào ngân hàng ở trạng thái PENDING.
 */
const realBaseUrl = process.env.AI_E2E_BASE_URL;
const shotDir = realBaseUrl ? 'docs/screenshots' : 'test-results/screenshots';

const PAGES = [
  'TLS (Transport Layer Security) bảo vệ dữ liệu truyền giữa máy khách và máy chủ. Phiên TLS bắt đầu khi máy khách gửi thông điệp ClientHello, trong đó có phiên bản giao thức, số ngẫu nhiên của máy khách và danh sách bộ mã hoá mà máy khách hỗ trợ. Máy chủ chọn một bộ mã hoá trong danh sách đó và trả lời bằng ServerHello.',
  'Sau ServerHello, máy chủ gửi chứng chỉ số của mình. Máy khách kiểm tra chứng chỉ dựa trên các tổ chức cấp chứng chỉ (CA) mà nó tin cậy. Nếu chứng chỉ hợp lệ, hai bên trao đổi khoá, thường bằng Diffie-Hellman trên đường cong elliptic (ECDHE), để tạo khoá phiên dùng chung mà không truyền khoá đó qua mạng.',
  'Khoá phiên là khoá đối xứng, được dùng để mã hoá dữ liệu ứng dụng vì mã hoá đối xứng nhanh hơn nhiều so với mã hoá bất đối xứng. Thông điệp Finished kết thúc quá trình bắt tay; nó chứa giá trị kiểm tra toàn bộ các thông điệp bắt tay trước đó để phát hiện việc bị sửa đổi trên đường truyền.',
];

test('lecturer generates questions from a PDF with a real provider and accepts one', async ({ page, browser }) => {
  mkdirSync(shotDir, { recursive: true });
  // 1. Tạo PDF 3 trang tiếng Việt bằng Chromium.
  const pdfPage = await browser.newPage();
  await pdfPage.setContent(`<html><body style="font-family: Arial, sans-serif; font-size: 14px">${PAGES.map((p, i) => `<section style="${i ? 'page-break-before: always;' : ''}"><h2>Trang ${i + 1}</h2><p>${p}</p></section>`).join('')}</body></html>`);
  const pdfPath = `test-results/tls-${Date.now()}.pdf`;
  await pdfPage.pdf({ path: pdfPath, format: 'A4' });
  await pdfPage.close();

  // 2. Endpoint: model cục bộ thật hoặc server giả.
  let n = 0;
  // Ba câu khác ý (luật gần trùng trong job sẽ chặn các câu chỉ khác số thứ tự).
  const FAKE = [
    { question: 'Máy khách gửi thông điệp nào đầu tiên trong TLS?', options: ['ServerHello', 'ClientHello', 'Finished', 'Certificate'], answer: 'B', explanation: 'Tài liệu nêu phiên TLS bắt đầu bằng ClientHello; phương án B đúng.' },
    { question: 'Máy khách dựa vào đâu để kiểm tra chứng chỉ số của máy chủ?', options: ['Khoá phiên dùng chung', 'Các CA mà nó tin cậy', 'Thông điệp Finished', 'Số ngẫu nhiên của máy'], answer: 'B', explanation: 'Theo tài liệu, máy khách kiểm tra chứng chỉ dựa trên các CA mà nó tin cậy.' },
    { question: 'Vì sao dữ liệu ứng dụng được mã hoá bằng khoá đối xứng?', options: ['Vì an toàn hơn khoá công khai', 'Vì đối xứng nhanh hơn nhiều', 'Vì không cần trao đổi khoá', 'Vì khoá do CA cấp phát'], answer: 'B', explanation: 'Tài liệu nêu mã hoá đối xứng nhanh hơn nhiều so với bất đối xứng.' },
  ];
  const fake = realBaseUrl ? undefined : await startFakeOpenAi((body) => {
    if (isDistractorCheck(body)) return { body: NOT_SUPPORTED };
    if (isSelfCheck(body)) return { body: completion(JSON.stringify({ answer: 'B', evidence: 'Phiên TLS bắt đầu khi máy khách gửi thông điệp ClientHello' })) };
    return { body: completion(JSON.stringify(FAKE[n++ % FAKE.length])) };
  });
  const prisma = new PrismaClient();
  const worker = createWorker({
    prisma,
    env: { AI_PROVIDER: 'openai_compatible', AI_BASE_URL: realBaseUrl ?? fake!.baseUrl, AI_MODEL: process.env.AI_E2E_MODEL ?? 'fake-model', AI_REQUEST_TIMEOUT_MS: '300000' },
    log: () => undefined,
  });

  try {
    await login(page, 'lecturer@examai.local');
    await page.goto('/lecturer/ai-questions');
    // Provider thật: nút tạo bị khoá khi chưa có tài liệu.
    await expect(page.getByText('Chọn tài liệu nguồn (bắt buộc)')).toBeVisible();
    await expect(page.getByRole('button', { name: /Tạo câu hỏi bằng AI/ })).toBeDisabled();

    await page.locator('input[type="file"][accept=".pdf,.docx,.xlsx,.csv,.txt,.md"]').setInputFiles(pdfPath);
    await expect(page.getByText(/Trạng thái tài liệu: Sẵn sàng/)).toBeVisible();
    await page.locator('select[name="difficulty"]').selectOption('MEDIUM');
    await page.locator('input[name="count"]').fill('3');
    await page.screenshot({ path: `${shotDir}/ai-generation-1-config.png`, fullPage: true });
    await page.getByRole('button', { name: /Tạo câu hỏi bằng AI/ }).click();
    await expect(page.getByText(/Đang tạo câu hỏi/)).toBeVisible();

    const jobId = new URL(page.url()).searchParams.get('job');
    expect(jobId).toBeTruthy();
    await worker.aiTick(jobId!);
    const job = await prisma.aiGenerationJob.findUniqueOrThrow({ where: { id: jobId! }, include: { candidates: true } });
    expect(['SUCCEEDED', 'FAILED']).toContain(job.status);
    expect(job.provider).toBe('openai_compatible');
    // Giảng viên không được thấy tên provider hay model, kể cả trong phản hồi API.
    const seen = await (await page.request.get(`/api/v1/ai/jobs/${jobId}`)).text();
    expect(seen).not.toMatch(/openai_compatible|fake-model/);
    await expect(page.locator('.section-heading')).not.toContainText('openai_compatible');
    // Chunk mang số trang thật.
    const pages = await prisma.knowledgeChunk.findMany({ where: { document: { jobs: { some: { jobId: jobId! } } } }, select: { page: true } });
    expect(new Set(pages.map((p) => p.page))).toEqual(new Set([1, 2, 3]));

    await expect(page.locator('.candidate-card').first()).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText(/Nguồn: tls-\d+\.pdf, trang \d/).first()).toBeVisible();
    await page.screenshot({ path: `${shotDir}/ai-generation-2-candidates.png`, fullPage: true });

    const acceptable = page.locator('.candidate-card').filter({ has: page.getByRole('button', { name: 'Đưa vào ngân hàng chờ duyệt' }) }).first();
    if (!realBaseUrl) expect(job).toMatchObject({ status: 'SUCCEEDED', errorCode: null });
    test.skip(Boolean(realBaseUrl) && (await acceptable.count()) === 0, 'Model thật không tạo được câu hợp lệ nào lần này; xem ảnh ứng viên');
    const questionText = (await acceptable.locator('.candidate-question').textContent())?.trim() ?? '';
    // Khi đang sửa, thẻ không còn nút nhận câu: giữ thẻ theo tiêu đề "Câu N".
    const heading = (await acceptable.locator('.candidate-head h3').textContent())!.trim();
    const card = page.locator('.candidate-card').filter({ has: page.getByRole('heading', { name: heading, exact: true }) });
    await card.getByRole('button', { name: 'Chỉnh sửa' }).click();
    const stem = card.getByRole('textbox', { name: 'Nội dung', exact: true });
    await stem.focus();
    await stem.press('ControlOrMeta+a');
    await card.getByRole('toolbar', { name: 'Định dạng: Nội dung', exact: true }).getByRole('button', { name: 'In đậm (Ctrl+B)', exact: true }).click();
    await card.getByRole('textbox', { name: 'Phương án B', exact: true }).click();
    await card.screenshot({ path: 'test-results/ai-rich-text/editor.png', animations: 'disabled' });
    await card.getByRole('button', { name: 'Lưu câu AI' }).click();
    await expect(card.locator('.candidate-question strong')).toHaveText(questionText);
    await card.screenshot({ path: 'test-results/ai-rich-text/preview.png', animations: 'disabled' });
    // Câu giả giống nhau ở mọi lần chạy: từ lần thứ hai giao diện hỏi xác nhận vì gần trùng câu đã có trong ngân hàng.
    page.once('dialog', (dialog) => void dialog.accept());
    await acceptable.getByRole('button', { name: 'Đưa vào ngân hàng chờ duyệt' }).click();
    await expect(page.getByText('Câu đang chờ duyệt trong ngân hàng.').first()).toBeVisible();
    await page.screenshot({ path: `${shotDir}/ai-generation-3-accepted.png`, fullPage: true });

    const accepted = await prisma.aiGeneratedCandidate.findFirstOrThrow({ where: { jobId: jobId!, status: 'ACCEPTED' }, include: { acceptedQuestion: { include: { options: true } } } });
    expect(accepted.acceptedQuestion).toMatchObject({ status: 'PENDING', content: questionText, sourceType: 'ai-generated', source: 'ai:openai_compatible' });
    expect(accepted.acceptedQuestion!.options.filter((o) => o.isCorrect)).toHaveLength(1);
    expect(accepted.acceptedQuestion!.contentHtml).toContain('<strong>');
  } finally {
    await worker.shutdown(1000);
    await fake?.close();
    await prisma.$disconnect();
  }
});
