import { statSync, writeFileSync } from 'node:fs';
import { emptyBundle, type Card, type ExportBundle } from '@julia-studyfox/core';
import { readBundle, readCounts } from './support/app.ts';
import { expect, test } from './support/test.ts';

/**
 * B11 T7 browser-scale budget: 2,200 synthetic cards (the planned size of the Gizmo rescue) through the real UI in Chromium.
 * Every step has the same budget (below); each run attaches its timings and the bundle size as `scale-timings.json`.
 * The baseline is recorded in docs/08-test-plan.md.
 */
const T = Date.UTC(2026, 0, 15, 12);
const DAY = 86_400_000;
const FOLDERS = 3;
const DECKS_PER_FOLDER = 10;
const LOOSE_DECKS = 10;
const DECKS = FOLDERS * DECKS_PER_FOLDER + LOOSE_DECKS;
const CARDS_PER_DECK = 55;
const CARDS = DECKS * CARDS_PER_DECK;

/**
 * Each step, from action to visible result, must finish within this many milliseconds. Measured on 2026-12-25 (Apple M5 Pro,
 * production preview): the slowest step took 339 ms, and 611 ms with the CPU throttled 4x as a stand-in for a CI runner.
 * 1.5 s is about 3x the local baseline with headroom for CI; a quadratic slip at 2,200 cards costs seconds.
 */
const STEP_BUDGET_MS = 1_500;
const STEPS = [
  'importPreview',
  'importWrite',
  'listDecks',
  'openDeck',
  'searchFirst',
  'searchNext',
  'backup',
  'restorePreview',
  'restoreWrite',
] as const;
type Step = (typeof STEPS)[number];

const FILLER =
  'This synthetic card carries a sentence of filler so its length resembles a real study card with some context.';

function scaleBundle(): ExportBundle {
  const b = emptyBundle('gizmo', T);
  const origin = (id: string) => ({
    source: 'gizmo' as const,
    gizmoId: `scale-${id}`,
    scrapedAt: T,
  });
  for (let f = 0; f < FOLDERS; f++) {
    b.folders.push({
      id: `f${f}`,
      name: `Scale folder ${f}`,
      position: f,
      createdAt: T,
      updatedAt: T,
    });
  }
  for (let d = 0; d < DECKS; d++) {
    const folder = Math.floor(d / DECKS_PER_FOLDER);
    b.decks.push({
      id: `d${d}`,
      title: `Scale deck ${d}`,
      ...(folder < FOLDERS ? { folderId: `f${folder}`, position: d % DECKS_PER_FOLDER } : {}),
      createdAt: T,
      updatedAt: T,
      origin: origin(`d${d}`),
    });
    for (let c = 0; c < CARDS_PER_DECK; c++) {
      const id = `c${d}-${c}`;
      const common = {
        id,
        deckId: `d${d}`,
        position: c,
        starred: false,
        createdAt: T,
        updatedAt: T,
        origin: origin(id),
      };
      const card: Card =
        c % 5 === 4
          ? {
              ...common,
              type: 'fill_blanks',
              content: {
                text: { md: `Kestrel blank ${d}-${c}: the word ==term${d}x${c}== fits. ${FILLER}` },
              },
            }
          : {
              ...common,
              type: 'qa',
              content: {
                question: { md: `Kestrel question ${d}-${c}: which term is this? ${FILLER}` },
                answer: { md: `It is ==term${d}x${c}==, written once.` },
              },
            };
      b.cards.push(card);
    }
  }
  b.cards.forEach((card, i) => {
    if (i % 4 !== 0) return;
    b.schedule.push({
      cardId: card.id,
      due: T - (i % 7) * DAY,
      state: 2,
      stability: 4,
      stabilityFast: 2,
      difficulty: 5,
      scheduledDays: 4,
      learningStep: 0,
      reps: 2,
      lapses: 0,
      lastReview: T - 3 * DAY,
    });
    b.reviewLogs.push({
      id: `r${i}`,
      cardId: card.id,
      deckId: card.deckId,
      rating: 3,
      state: 2,
      reviewedAt: T - (i % 30) * DAY,
      due: T + DAY,
      scheduledDays: 4,
      stability: 4,
      difficulty: 5,
      questionKind: 'typing',
      correct: true,
      durationMs: 1200,
    });
  });
  return b;
}

test('2,200 cards import, list, search, back up and restore within budget', async ({
  page,
}, info) => {
  test.skip(
    info.project.name !== 'chromium',
    'the scale budget is measured in desktop Chromium only',
  );
  test.setTimeout(300_000);

  const bundle = scaleBundle();
  expect(bundle.cards).toHaveLength(CARDS);
  const bundlePath = info.outputPath('scale-bundle.json');
  writeFileSync(bundlePath, JSON.stringify(bundle));

  const timings: Partial<Record<Step, number>> = {};
  const timed = async (step: Step, action: () => Promise<void>) => {
    const start = Date.now();
    await action();
    timings[step] = Date.now() - start;
  };

  // ---- import through the Settings file input: preview, then write
  await page.goto('/settings');
  const importDialog = page.getByRole('dialog', { name: 'Import bundle' });
  await timed('importPreview', async () => {
    await page.getByTestId('import-input').setInputFiles(bundlePath);
    await expect(importDialog.getByRole('row', { name: /^Cards/ }).getByRole('cell')).toHaveText([
      String(CARDS),
      '0',
      '0',
    ]);
  });
  await timed('importWrite', async () => {
    await importDialog.getByRole('button', { name: 'Import', exact: true }).click();
    await expect(importDialog).toBeHidden();
    await expect(page.getByTestId('count-cards')).toHaveText(String(CARDS));
  });

  // ---- list: My decks shows the folders and loose decks; a deck pages its 55 cards 50 at a time
  await timed('listDecks', async () => {
    await page.goto('/decks');
    await expect(page.getByTestId('deck-card')).toHaveCount(FOLDERS + LOOSE_DECKS);
  });
  await timed('openDeck', async () => {
    await page.getByRole('link', { name: `Scale deck ${DECKS - 1}`, exact: true }).click();
    await expect(page.getByTestId('card-row')).toHaveCount(50);
  });
  await page.getByRole('button', { name: /Show more/ }).click();
  await expect(page.getByTestId('card-row')).toHaveCount(CARDS_PER_DECK);

  // ---- search: the first query builds the index over every card; a later one reuses it
  const searchBox = page.getByRole('searchbox', { name: 'Search cards and decks' });
  const results = page.getByTestId('search-result');
  await page.goto('/search');
  await timed('searchFirst', async () => {
    await searchBox.fill('kestrel');
    await expect(page.getByText(/^2,?200 results$/)).toBeVisible();
  });
  await timed('searchNext', async () => {
    await searchBox.fill('term17x33');
    await expect(results.first()).toContainText('Kestrel question 17-33');
  });

  // ---- back up: download the whole set
  const before = await readCounts(page);
  expect(before).toMatchObject({ decks: DECKS, cards: CARDS, schedule: CARDS / 4 });
  const backupPath = info.outputPath('scale-backup.json');
  await timed('backup', async () => {
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Export backup' }).click();
    await (await download).saveAs(backupPath);
  });
  const backup = readBundle(backupPath);
  expect(backup.cards).toHaveLength(CARDS);
  expect(backup.reviewLogs).toHaveLength(CARDS / 4);

  // ---- wipe the database behind the app's back, then replace-restore from the backup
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
  const restoreDialog = page.getByRole('dialog', { name: 'Restore from backup' });
  await timed('restorePreview', async () => {
    await page.getByTestId('restore-input').setInputFiles(backupPath);
    await expect(restoreDialog.getByTestId('import-counts')).toContainText('Cards');
  });
  await timed('restoreWrite', async () => {
    await restoreDialog.getByRole('button', { name: 'Replace all data' }).click();
    await expect(restoreDialog).toBeHidden();
    await expect(page.getByTestId('count-cards')).toHaveText(String(CARDS));
  });
  expect(await readCounts(page)).toEqual(before);

  const report = {
    cards: CARDS,
    bundleBytes: statSync(bundlePath).size,
    backupBytes: statSync(backupPath).size,
    timingsMs: timings,
    stepBudgetMs: STEP_BUDGET_MS,
  };
  await info.attach('scale-timings.json', {
    body: JSON.stringify(report, null, 2),
    contentType: 'application/json',
  });
  console.log(`scale: ${JSON.stringify(report)}`);
  for (const step of STEPS) {
    expect.soft(timings[step], `${step} took ${timings[step]} ms`).toBeLessThan(STEP_BUDGET_MS);
  }
});
