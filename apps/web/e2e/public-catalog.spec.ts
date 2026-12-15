import { expect, test } from './support/test.ts';
import { readCounts } from './support/app.ts';

test('imports all built-in public decks idempotently with an add-new preview', async ({ page }) => {
  await page.goto('/public-decks');
  const catalog = page.getByTestId('public-deck');
  await expect(catalog).toHaveCount(4);

  const polish = catalog.filter({ hasText: 'A-level Polish' });
  await expect(polish).toContainText('465 cards');
  await polish.getByRole('button', { name: /Review import/ }).click();

  const dialog = page.getByRole('dialog', { name: 'Import public deck' });
  await expect(dialog.getByTestId('import-counts')).toBeVisible();
  await expect(dialog.getByText('Replace everything')).toHaveCount(0);
  const cardRow = dialog.getByRole('row', { name: /^Cards/ });
  await expect(cardRow.getByRole('cell').nth(0)).toHaveText('465');
  await expect(dialog.getByLabel(/Overwrite matching decks and cards/)).not.toBeChecked();

  await dialog.getByRole('button', { name: 'Import', exact: true }).click();
  await expect(dialog).toBeHidden();
  expect((await readCounts(page)).cards).toBe(465);

  await page.goto('/public-decks');
  await polish.getByRole('button', { name: /Review again/ }).click();
  const repeat = page.getByRole('dialog', { name: 'Import public deck' });
  await expect(repeat.getByTestId('import-counts')).toBeVisible();
  await expect(
    repeat
      .getByRole('row', { name: /^Cards/ })
      .getByRole('cell')
      .nth(2),
  ).toHaveText('465');
  await repeat.getByRole('button', { name: 'Cancel' }).click();
  expect((await readCounts(page)).cards).toBe(465);

  for (const title of ['A-level Psychology', 'A- level Chemistry', 'A- level Biology']) {
    await page.goto('/public-decks');
    const deck = page.getByTestId('public-deck').filter({ hasText: title });
    await deck.getByRole('button', { name: /Review import/ }).click();
    const importDialog = page.getByRole('dialog', { name: 'Import public deck' });
    await expect(importDialog.getByTestId('import-counts')).toBeVisible();
    await importDialog.getByRole('button', { name: 'Import', exact: true }).click();
    await expect(importDialog).toBeHidden();
  }
  const counts = await readCounts(page);
  expect(counts.cards).toBe(3297);
  expect(counts.media).toBe(83);
});
