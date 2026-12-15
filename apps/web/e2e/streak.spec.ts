import { expect, test } from './support/test.ts';

test('the streak starts at 78 days, opens a calendar, and can be reset to 0 in Settings', async ({
  page,
}) => {
  await page.goto('/');
  const chip = page.getByTestId('streak-chip');
  await expect(chip).toHaveAccessibleName('Day streak: 78');
  await expect(page.getByTestId('stat-streak')).toHaveText('78');

  await chip.click();
  const dialog = page.getByRole('dialog', { name: '78 day streak' });
  await expect(dialog.getByTestId('streak-next')).toHaveText('1 question to get: Flame');
  await expect(dialog.getByRole('img', { name: /starting streak/ }).first()).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();

  await page.goto('/settings');
  await page.getByTestId('streak-reset').click();
  await page
    .getByRole('dialog', { name: 'Reset your streak to 0?' })
    .getByRole('button', { name: 'Reset streak' })
    .click();
  await expect(page.getByText('Starting streak days removed.')).toBeVisible();
  await expect(page.getByTestId('streak-reset')).toBeHidden();

  await page.goto('/');
  await expect(page.getByTestId('stat-streak')).toHaveText('0');
  // a reset is not undone by reloading
  await page.reload();
  await expect(page.getByTestId('stat-streak')).toHaveText('0');
});
