import { type Page } from '@playwright/test';
import { openDeck, openImportDialog } from './support/app.ts';
import { expect, test } from './support/test.ts';

// Synthetic fixture: Alpha facts (12 cards), Beta blanks (8), Zeta mixed types (10).
const TOTAL_CARDS = 30;

async function count(page: Page, key: string): Promise<number> {
  const cell = page.getByTestId(`count-${key}`);
  await expect(cell).toHaveText(/^\d+$/);
  return Number(await cell.innerText());
}

async function expectCounts(page: Page, expected: Record<string, number>) {
  await page.goto('/settings');
  for (const [key, value] of Object.entries(expected)) {
    await expect(page.getByTestId(`count-${key}`), key).toHaveText(String(value));
  }
}

test('deleted decks and cards stay deleted, keep their history, and can be brought back', async ({
  page,
}) => {
  // ---- import, then study one card of Alpha as a flashcard so there is review history
  let dialog = await openImportDialog(page);
  await dialog.getByRole('button', { name: 'Import', exact: true }).click();
  await expect(dialog).toBeHidden();
  await page.getByLabel('Question style').selectOption('flashcard');
  await page.getByRole('button', { name: 'Save study settings' }).click();
  // a full page load right away could cut the pending IndexedDB write short
  await expect(page.getByText('Study settings saved')).toBeVisible();
  await openDeck(page, ['Synthetic', 'Alpha facts']);
  await page.getByRole('link', { name: 'Study deck' }).click();
  await page.locator('[data-question-kind="flashcard"]').waitFor();
  await page.keyboard.press('Space');
  await page.keyboard.press('3');
  await page.getByRole('button', { name: 'End session' }).click();
  await expect(page.getByTestId('session-summary')).toBeVisible();
  await page.goto('/');
  await expect(page.getByTestId('stat-streak')).toHaveText('79');

  // ---- delete the studied deck from its own page, and one card of another deck
  await openDeck(page, ['Synthetic', 'Alpha facts']);
  await page.getByRole('button', { name: /^Delete Alpha facts$/ }).click();
  const deleteDeck = page.getByRole('dialog', { name: 'Delete deck?' });
  await expect(deleteDeck).toContainText('review history stays');
  await deleteDeck.getByRole('button', { name: 'Delete deck' }).click();
  // it was inside the Synthetic folder, so that is where the page goes next
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Synthetic');
  await expect(page.getByTestId('subdeck-row')).toHaveCount(1);

  await page.getByTestId('subdeck-row').filter({ hasText: 'Beta blanks' }).click();
  await page
    .getByTestId('card-row')
    .first()
    .getByRole('button', { name: /^Delete/ })
    .click();
  await page
    .getByRole('dialog', { name: 'Delete card?' })
    .getByRole('button', { name: 'Delete card' })
    .click();
  await expect(page.getByTestId('card-row')).toHaveCount(7);

  // the deleted deck's review still counts: the streak and the review total are unchanged
  await page.goto('/');
  await expect(page.getByTestId('stat-streak')).toHaveText('79');
  const remaining = TOTAL_CARDS - 12 - 1;
  await expectCounts(page, { decks: 2, cards: remaining, reviewLogs: 1, deletions: 14 });

  // ---- importing the same file again leaves the deleted items out
  dialog = await openImportDialog(page);
  await expect(dialog.getByTestId('deleted-in-file')).toContainText('1 deck and 13 cards');
  await expect(dialog.getByTestId('deleted-in-file')).toContainText('They stay deleted.');
  await dialog.getByRole('button', { name: 'Import', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expectCounts(page, { decks: 2, cards: remaining, reviewLogs: 1, deletions: 14 });

  // ---- backup -> wipe -> restore keeps the deletions and the history
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export backup' }).click();
  const backupPath = test.info().outputPath('backup.json');
  await (await downloadPromise).saveAs(backupPath);
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const req = indexedDB.deleteDatabase('daz-gizmo');
        req.onsuccess = () => resolve();
        req.onerror = () => reject(req.error);
      }),
  );
  await page.reload();
  await expect(page.getByTestId('count-cards')).toHaveText('0');
  await page.getByTestId('restore-input').setInputFiles(backupPath);
  const restore = page.getByRole('dialog', { name: 'Restore from backup' });
  await restore.getByRole('button', { name: 'Replace all data' }).click();
  await expect(restore).toBeHidden();
  await expectCounts(page, { decks: 2, cards: remaining, reviewLogs: 1, deletions: 14 });

  // a Gizmo import after the restore still does not bring them back
  dialog = await openImportDialog(page);
  await expect(dialog.getByTestId('deleted-in-file')).toContainText('1 deck and 13 cards');
  await dialog.getByRole('button', { name: 'Import', exact: true }).click();
  await expect(dialog).toBeHidden();
  expect(await count(page, 'cards')).toBe(remaining);

  // ---- on request, an import brings everything back with its history
  dialog = await openImportDialog(page);
  await dialog.getByLabel('Bring back what I deleted').check();
  await expect(dialog.getByTestId('deleted-in-file')).toContainText('They will be brought back.');
  await expect(
    dialog
      .getByRole('row', { name: /^Cards/ })
      .getByRole('cell')
      .first(),
  ).toHaveText('13');
  await dialog.getByRole('button', { name: 'Import', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expectCounts(page, { decks: 3, cards: TOTAL_CARDS, reviewLogs: 1, deletions: 0 });
  // the fixture carries no schedules, so the brought-back deck starts new; its review still counts
  await openDeck(page, ['Synthetic', 'Alpha facts']);
  await expect(page.getByText('12 cards · 0 due · 12 new')).toBeVisible();
  await page.goto('/');
  await expect(page.getByTestId('stat-streak')).toHaveText('79');
});
