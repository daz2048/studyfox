import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseBundle, type ExportBundle } from '@julia-studyfox/core';
import { expect, type Page } from '@playwright/test';

/** Synthetic bundle with every card type: Alpha facts (12), Beta blanks (8), Zeta mixed types (10). */
export const FIXTURE_PATH = join(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  'fixtures',
  'synthetic-bundle.json',
);

/** Reads and validates a bundle file; throws with the schema errors when it is not a valid bundle. */
export function readBundle(path: string): ExportBundle {
  const parsed = parseBundle(JSON.parse(readFileSync(path, 'utf8')));
  if (!parsed.ok) throw new Error(parsed.errors.join('\n'));
  return parsed.value;
}

export const fixtureBundle: ExportBundle = readBundle(FIXTURE_PATH);

export const COUNT_KEYS = ['folders', 'decks', 'cards', 'schedule', 'reviewLogs', 'media'] as const;
export type Counts = Record<(typeof COUNT_KEYS)[number], number>;

/** The table counts shown on the Settings page. */
export async function readCounts(page: Page): Promise<Counts> {
  await page.goto('/settings');
  const counts = {} as Counts;
  for (const key of COUNT_KEYS) {
    const cell = page.getByTestId(`count-${key}`);
    await expect(cell).toHaveText(/^\d+$/);
    counts[key] = Number(await cell.innerText());
  }
  return counts;
}

/** Opens the import dialog for a bundle file through the Settings file input; the caller confirms it. */
export async function openImportDialog(page: Page, file: string = FIXTURE_PATH) {
  await page.goto('/settings');
  await page.getByTestId('import-input').setInputFiles(file);
  const dialog = page.getByRole('dialog', { name: 'Import bundle' });
  await expect(dialog.getByTestId('import-counts')).toBeVisible();
  return dialog;
}

/**
 * Imports the synthetic bundle with every card's import origin removed, as if the cards were written here. Only such
 * cards (or study time) make the "never backed up" reminder appear; imported ones can simply be imported again.
 */
export async function importOwnCardsThroughUi(page: Page, outputPath: string) {
  const own = {
    ...fixtureBundle,
    cards: fixtureBundle.cards.map(({ origin: _origin, ...card }) => card),
  };
  writeFileSync(outputPath, JSON.stringify(own));
  await importBundleThroughUi(page, outputPath);
}

/** Imports a bundle file through the UI and waits until the dialog has closed (the write is done). */
export async function importBundleThroughUi(page: Page, file: string = FIXTURE_PATH) {
  const dialog = await openImportDialog(page, file);
  await dialog.getByRole('button', { name: 'Import', exact: true }).click();
  await expect(dialog).toBeHidden();
}

/** Opens a deck from My decks, which lists only top-level decks: `['Synthetic', 'Alpha facts']` goes through the Synthetic folder. */
export async function openDeck(page: Page, path: readonly [string, ...string[]]) {
  await page.goto('/decks');
  await page.getByRole('link', { name: path[0], exact: true }).click();
  for (const name of path.slice(1)) {
    await page.getByTestId('subdeck-row').filter({ hasText: name }).click();
  }
}

/**
 * Switches the running study session to another question style. Flashcards are the saved default, so
 * specs that need typed, multiple-choice or native questions choose Mixed for that session only.
 */
export async function useSessionStyle(page: Page, style: 'mixed' | 'flashcard') {
  const button = page.getByRole('button', { name: /Style/ });
  await button.click();
  await page.getByLabel('Question style').selectOption(style);
  await button.click();
  await expect(page.getByLabel('Question style')).toBeHidden();
}

/** Shows the answer of the flashcard on screen and rates it with a key (1 = Again … 4 = Easy). */
export async function rate(page: Page, key: string) {
  const progress = page.getByTestId('study-progress');
  const before = await progress.innerText();
  await page.keyboard.press('Space');
  await expect(page.getByRole('group', { name: /how well/i })).toBeVisible();
  await page.keyboard.press(key);
  await page.waitForFunction(
    (prev) => document.querySelector('[data-testid="study-progress"]')?.textContent !== prev,
    before,
  );
}
