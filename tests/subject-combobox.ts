import type { Locator } from '@playwright/test';

/** Operate the visible control; never mutate the submitted hidden value. */
export async function chooseSubject(trigger: Locator, choice: { id?: string; label?: string; index?: number }) {
  await trigger.click();
  const page = trigger.page();
  const list = page.getByRole('listbox');
  await list.waitFor({ state: 'visible' });
  const options = list.getByRole('option');
  if (choice.id !== undefined) {
    const option = list.locator('[data-subject-id]');
    // IDs may contain characters meaningful to CSS, so compare attributes directly.
    const index = await option.evaluateAll((nodes, id) => nodes.findIndex(node => node.getAttribute('data-subject-id') === id), choice.id);
    if (index < 0) throw new Error('Không tìm thấy môn trong combobox');
    await option.nth(index).click();
  } else if (choice.label !== undefined) {
    await page.getByRole('combobox', { name: 'Tìm môn học', exact: true }).fill(choice.label);
    await options.filter({ hasText: choice.label }).first().click();
  } else await options.nth(choice.index ?? 0).click();
  await list.waitFor({ state: 'hidden' });
}
