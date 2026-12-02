import { expect, test, type Locator, type Page } from '@playwright/test';
import { PrismaClient } from '@prisma/client';
import { hash } from 'argon2';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fixedSemesters } from '../../prisma/fixed-semesters';
import { login, openStudentExam } from '../e2e/helpers';

// Dùng mẫu HTML trơ để kiểm tra danh sách cho phép của trình soạn và máy chủ.
const richSample = (text: string) =>
  `<p style="color:red" onclick=""><strong>${text}</strong><img alt="" onerror=""><script type="application/json">{}</script><a href="javascript:">.</a></p>`;
const forbiddenMarkup = /<\/?(?:script|img|a)\b|\s(?:on\w+|style|href)\s*=|javascript:/i;

async function pasteRich(editor: Locator, text: string) {
  await editor.click();
  await editor.evaluate((element, html) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/html', html);
    element.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
  }, richSample(text));
  await expect(editor.locator('strong')).toHaveText(text);
}

async function checkSafeContent(page: Page) {
  expect(await page.evaluate(() => {
    const elements = Array.from(document.querySelectorAll('main *'));
    const attributes = elements.flatMap((element) => Array.from(element.attributes));
    return {
      script: elements.some((element) => element.matches('script')),
      unsafeAttribute: attributes.some(({ name, value }) => /^on/i.test(name) || /^javascript:/i.test(value.trim())),
      inlineRichStyle: !!document.querySelector('.rich-content [style], .ProseMirror [style]'),
      markerSet: Object.hasOwn(window, '__xss'),
      violations: Reflect.get(window, 'qb03CspViolations'),
    };
  })).toEqual({ script: false, unsafeAttribute: false, inlineRichStyle: false, markerSet: false, violations: [] });
}

test('QB03 giữ định dạng hợp lệ qua soạn câu, thi và công bố kết quả', async ({ page, browser, baseURL }) => {
  if (!new URL(process.env.DATABASE_URL ?? '').pathname.endsWith('_test')) throw new Error('QB03 chỉ chạy trên database có hậu tố _test.');
  const prisma = new PrismaClient();
  const studentContext = await browser.newContext({ baseURL });
  const studentPage = await studentContext.newPage();
  const browserErrors: string[] = [];
  try {
    for (const screen of [page, studentPage]) {
      await screen.addInitScript(() => {
        const violations: string[] = [];
        Reflect.set(window, 'qb03CspViolations', violations);
        document.addEventListener('securitypolicyviolation', (event) => violations.push(event.violatedDirective));
      });
      screen.on('pageerror', (error) => browserErrors.push(error.message));
      screen.on('console', (message) => {
        if (/violates the following Content Security Policy|Refused to .*Content Security Policy/i.test(message.text())) browserErrors.push(message.text());
      });
      // Vite dev cần HMR. Bật chế độ này khi phục vụ bản build qua Vite preview.
      if (process.env.QB03_ENFORCE_CSP === 'true') {
        const config = await readFile('deploy/nginx.prod.conf', 'utf8');
        const policy = config.match(/add_header Content-Security-Policy "([^"]+)"/)?.[1];
        expect(policy).toBeTruthy();
        await screen.route('**/*', async (route) => {
          if (route.request().resourceType() !== 'document') return route.continue();
          const response = await route.fetch();
          await route.fulfill({ response, headers: { ...response.headers(), 'content-security-policy': policy! } });
        });
      }
    }

    const suffix = randomUUID().slice(0, 8);
    const password = 'QaRichText123!';
    const passwordHash = await hash(password);
    const lecturer = await prisma.user.create({ data: { email: `qb03-gv-${suffix}@test.examai.local`, displayName: 'Giảng viên kiểm thử định dạng', role: 'LECTURER', canReviewQuestions: true, passwordHash } });
    const student = await prisma.user.create({ data: { email: `qb03-sv-${suffix}@test.examai.local`, displayName: 'Thí sinh kiểm thử định dạng', role: 'STUDENT', passwordHash } });
    await prisma.semester.createMany({ data: fixedSemesters(), skipDuplicates: true });
    const semester = await prisma.semester.findUniqueOrThrow({ where: { code: 'HK1-2026-2027' } });
    const subject = await prisma.subject.create({ data: { code: `QB03-${suffix}`, name: `Môn kiểm thử định dạng ${suffix}` } });
    await prisma.lecturerSubject.create({ data: { lecturerId: lecturer.id, subjectId: subject.id } });
    await prisma.studentProfile.create({ data: { userId: student.id, studentCode: `QB03-${suffix}` } });
    const section = await prisma.courseSection.create({ data: {
      subjectId: subject.id, semesterId: semester.id, lecturerId: lecturer.id,
      code: `QB03-${suffix}`, name: 'Lớp kiểm thử định dạng', legacyTerm: semester.name,
      enrollments: { create: { studentId: student.id } },
    } });
    const stem = 'Trong hệ Mặt Trời, hành tinh nào gần Mặt Trời nhất?';
    const options = ['Sao Thủy', 'Sao Kim', 'Trái Đất', 'Sao Hỏa'];
    const explanation = 'Sao Thủy có quỹ đạo gần Mặt Trời nhất';

    await login(page, lecturer.email, password);
    await page.goto(`/lecturer/questions/new?subjectId=${subject.id}`);
    await pasteRich(page.locator('#composer-stem'), stem);
    for (const [index, option] of options.entries()) await pasteRich(page.locator(`#composer-option-${index}`), option);
    await pasteRich(page.locator('#composer-explanation'), explanation);
    await expect(page.locator('.composer-preview-stem strong')).toHaveText(stem);
    await checkSafeContent(page);
    await page.getByRole('radio', { name: 'A', exact: true }).click();
    const save = page.waitForResponse((res) => res.url().endsWith('/questions') && res.request().method() === 'POST');
    await page.getByRole('button', { name: 'Lưu và về ngân hàng' }).click();
    const saved = await save;
    expect(saved.status()).toBe(201);
    const question = await saved.json();
    const assertStoredHtml = async () => {
      const stored = await prisma.question.findUniqueOrThrow({
        where: { id: question.id }, include: { options: { orderBy: { position: 'asc' } } },
      });
      const fields = [stored.contentHtml, ...stored.options.map((option) => option.contentHtml), stored.explanationHtml];
      for (const [index, value] of [stem, ...options, explanation].entries()) {
        expect(fields[index]).toContain(`<strong>${value}</strong>`);
        expect(fields[index]).not.toMatch(forbiddenMarkup);
      }
    };
    await assertStoredHtml();
    await expect(page).toHaveURL(/\/lecturer\/questions\?/);

    const csrf = (await page.context().cookies()).find(({ name }) => name === 'examai_csrf');
    expect(csrf).toBeDefined();
    const headers = { 'x-csrf-token': csrf!.value };
    const api = '/api/v1';
    // Kiểm tra lớp lọc máy chủ riêng vì clipboard có thể đã bỏ các thẻ và thuộc tính.
    const normalized = await page.request.patch(`${api}/questions/${question.id}`, { headers, data: {
      version: question.version, subjectId: subject.id, content: stem, contentHtml: richSample(stem), difficulty: 'MEDIUM',
      explanation, explanationHtml: richSample(explanation),
      options: options.map((content, index) => ({ content, contentHtml: richSample(content), isCorrect: index === 0 })),
    } });
    expect(normalized.status()).toBe(200);
    await assertStoredHtml();

    await page.reload();
    await page.locator('.question-summary').filter({ hasText: stem }).click();
    const bankDetail = page.locator('.question-detail-panel');
    await expect(bankDetail.locator('.rich-content strong').filter({ hasText: explanation })).toBeVisible();
    await checkSafeContent(page);
    await bankDetail.getByRole('button', { name: 'Gửi duyệt' }).click();
    await bankDetail.getByRole('button', { name: 'Phê duyệt' }).click();
    await expect.poll(async () => (await prisma.question.findUniqueOrThrow({ where: { id: question.id } })).status).toBe('APPROVED');

    const title = `Kỳ thi kiểm thử định dạng ${suffix}`;
    const examResponse = await page.request.post(`${api}/exams`, { headers, data: {
      subjectId: subject.id, semesterId: semester.id, title, type: 'CLASS_BASED', mode: 'ASYNCHRONOUS',
      opensAt: new Date(Date.now() + 60_000).toISOString(), closesAt: new Date(Date.now() + 7_200_000).toISOString(),
      durationSeconds: 1800, maxAttempts: 1, shuffleQuestions: false, shuffleOptions: false,
    } });
    expect(examResponse.status(), await examResponse.text()).toBe(201);
    const exam = await examResponse.json();
    const scope = await page.request.put(`${api}/exams/${exam.id}/scope`, { headers, data: { sectionIds: [section.id], expectedUpdatedAt: exam.updatedAt } });
    expect(scope.status()).toBe(200);
    const paper = await page.request.put(`${api}/exams/${exam.id}/questions`, { headers, data: {
      questions: [{ questionId: question.id, weight: 1 }], expectedUpdatedAt: (await scope.json()).updatedAt,
    } });
    expect(paper.status()).toBe(200);

    await page.goto(`/lecturer/exams/${exam.id}?step=3`);
    await expect(page.locator('.paper-stem .rich-content strong')).toHaveText(stem);
    await checkSafeContent(page);
    await page.getByRole('button', { name: 'Kiểm tra', exact: true }).click();
    await page.getByRole('button', { name: 'Công bố kỳ thi', exact: true }).click();
    const published = page.waitForResponse((res) => res.url().endsWith(`/exams/${exam.id}/publish`));
    await page.getByRole('dialog').getByRole('button', { name: 'Xác nhận công bố', exact: true }).click();
    expect((await published).status()).toBe(201);
    await page.getByRole('button', { name: /Đề thi đã chốt/ }).click();
    await expect(page.locator('.exam-published-questions .rich-content strong').filter({ hasText: stem })).toBeVisible();
    await checkSafeContent(page);

    await prisma.exam.update({ where: { id: exam.id }, data: { opensAt: new Date(Date.now() - 60_000) } });
    await login(studentPage, student.email, password);
    const studentPaper = studentPage.waitForResponse((res) => /\/attempts\/[^/]+\/questions$/.test(res.url()));
    await openStudentExam(studentPage, title);
    expect(await (await studentPaper).text()).not.toMatch(/isCorrect|correct_option|explanation|context|seed/i);
    await expect(studentPage.locator('.question-stage .rich-content strong').filter({ hasText: stem })).toBeVisible();
    await expect(studentPage.getByText(explanation)).toHaveCount(0);
    await checkSafeContent(studentPage);
    await studentPage.locator('.answer-option').filter({ hasText: options[0] }).click();
    await expect(studentPage.getByText(/Đã lưu lúc/)).toBeVisible();
    await studentPage.locator('.navigator').getByRole('button', { name: 'Nộp bài' }).click();
    await studentPage.getByRole('button', { name: 'Xác nhận nộp bài' }).click();
    await expect(studentPage.getByText('Bài làm đã được ghi nhận.')).toBeVisible();

    await prisma.exam.update({ where: { id: exam.id }, data: { closesAt: new Date(Date.now() - 1000) } });
    await page.goto(`/lecturer/reports?sectionId=${section.id}&examId=${exam.id}`);
    await expect(page.getByText(stem, { exact: false }).first()).toBeVisible();
    await checkSafeContent(page);
    await page.getByRole('checkbox', { name: /Hiển thị đáp án và lời giải/ }).check();
    await page.getByRole('button', { name: 'Công bố kết quả', exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Công bố kết quả', exact: true }).click();
    await expect(page.getByText('Đã công bố kết quả và quyền xem cho thí sinh.')).toBeVisible();
    const csv = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Xuất CSV' }).click();
    const csvText = await readFile(await (await csv).path(), 'utf8');
    expect(csvText).toContain(student.displayName);
    expect(csvText).not.toContain(stem);
    expect(csvText).not.toContain(explanation);
    expect(csvText).not.toMatch(forbiddenMarkup);

    await studentPage.reload();
    const review = studentPage.locator('.review-card');
    await expect(review.locator('.review-stem')).toContainText(stem);
    await expect(review.getByText(explanation, { exact: false })).toBeVisible();
    await expect(review.locator('.review-status')).toHaveText('Đúng');
    await checkSafeContent(studentPage);
    expect(browserErrors).toEqual([]);
  } finally {
    await studentContext.close();
    await prisma.$disconnect();
  }
});
