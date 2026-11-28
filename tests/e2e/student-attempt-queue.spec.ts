import { test, expect } from '@playwright/test';

test('rapid answers are serialized and submit waits for the last acknowledgement', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Email', { exact: true }).fill('student@examai.local');
  await page.locator('input[name="password"]').fill('Demo123!');
  await page.getByRole('button', { name: 'Tiếp tục', exact: true }).click();
  await expect(page.locator('.app-shell')).toBeVisible();

  let revision = 0;
  let selected: string | null = null;
  const saves: { revision: number; selected_option_id: string | null; flagged: boolean }[] = [];
  let submittedAfterAck = false;
  await page.route('**/api/v1/attempts/queue-fixture', async (route) => {
    await route.fulfill({ json: {
      attempt_id: 'queue-fixture', status: submittedAfterAck ? 'SUBMITTED' : 'IN_PROGRESS',
      server_time: new Date().toISOString(), deadline_at: new Date(Date.now() + 300_000).toISOString(),
      questions: [{ attempt_question_id: 'question-one', content: 'Chọn một đáp án',
        options: ['a', 'b', 'c'].map((id) => ({ id, content: id.toUpperCase() })),
        selected_option_id: selected, flagged: false, revision }],
    } });
  });
  await page.route('**/api/v1/attempts/queue-fixture/answers/question-one', async (route) => {
    const body = route.request().postDataJSON();
    saves.push(body);
    await new Promise((resolve) => setTimeout(resolve, 250));
    if (body.revision !== revision + 1) { await route.fulfill({ status: 409, json: { message: 'Revision đã cũ' } }); return; }
    revision = body.revision; selected = body.selected_option_id;
    await route.fulfill({ json: { revision, saved_at: new Date().toISOString() } });
  });
  await page.route('**/api/v1/attempts/queue-fixture/submit', async (route) => {
    submittedAfterAck = revision > 0 && selected === 'c';
    await route.fulfill({ json: { status: 'SUBMITTED', submitted_at: new Date().toISOString() } });
  });
  await page.route('**/api/v1/attempts/queue-fixture/result', async (route) => {
    await route.fulfill({ json: { status: 'SUBMITTED', published: false, permissions: { score: false, answers: false, explanations: false } } });
  });

  await page.goto('/student/attempts/queue-fixture');
  await expect(page.locator('.answer-option')).toHaveCount(3);
  await page.locator('.answer-option').nth(0).click();
  await page.locator('.answer-option').nth(1).click();
  await page.locator('.answer-option').nth(2).click();
  await page.getByRole('button', { name: 'Xem lại sau' }).click();
  await page.locator('.navigator').getByRole('button', { name: 'Nộp bài' }).click();
  await page.getByRole('button', { name: 'Xác nhận nộp bài' }).click();
  await expect(page.getByText('Bài làm đã được ghi nhận.')).toBeVisible();
  expect(submittedAfterAck).toBe(true);
  expect(saves[0].revision).toBe(1);
  expect(saves.at(-1)?.selected_option_id).toBe('c');
  expect(saves.at(-1)?.flagged).toBe(true);
  expect(saves.every((item, index) => item.revision === index + 1)).toBe(true);
});
