import { type Locator, type Page } from '@playwright/test';
import { highlightsOf, type Card } from '@julia-studyfox/core';
import {
  FIXTURE_PATH,
  fixtureBundle,
  importBundleThroughUi,
  openDeck,
  readBundle,
  readCounts,
  useSessionStyle,
} from './support/app.ts';
import { expect, test } from './support/test.ts';

const textOf = (card: Card): string => {
  switch (card.type) {
    case 'qa':
      return card.content.question.md;
    case 'fill_blanks':
      return card.content.text.md;
    case 'multi_select':
      return card.content.question.md;
    case 'order_items':
      return card.content.prompt.md;
    case 'match_pairs':
      return card.content.prompt?.md ?? '';
    case 'true_false':
      return card.content.statement.md;
    default:
      return '';
  }
};

/** Finds the fixture card a question belongs to: by its full text, else by its leading label, e.g. "Alpha fact 3:". */
function cardFor(questionText: string): Card | undefined {
  const exact = fixtureBundle.cards.find(
    (c) => textOf(c) !== '' && questionText.includes(textOf(c)),
  );
  if (exact) return exact;
  return fixtureBundle.cards.find((c) => {
    const key = textOf(c).split(':')[0];
    return key !== undefined && key.length > 3 && questionText.includes(`${key}:`);
  });
}

/** The highlights that are blanked out of what is on screen, in reading order. */
function blankedAnswers(card: Card, shownText: string): string[] {
  const source = card.type === 'qa' ? (card.content.answer?.md ?? '') : textOf(card);
  return highlightsOf(source).filter((h) => !shownText.includes(h));
}

type Kind =
  | 'typing'
  | 'multiple_choice'
  | 'flashcard'
  | 'true_false'
  | 'multi_select'
  | 'order_items'
  | 'match_pairs';
const NATIVE_KINDS: Kind[] = ['true_false', 'multi_select', 'order_items', 'match_pairs'];

/** Answers a true/false, multi-select, order or match question correctly, using the fixture card. */
async function answerNative(panel: Locator, kind: Kind, card: Card): Promise<void> {
  if (card.type === 'true_false' && kind === 'true_false') {
    await panel.getByRole('button', { name: card.content.answer ? 'True' : 'False' }).click();
  } else if (card.type === 'multi_select' && kind === 'multi_select') {
    for (const option of card.content.options.filter((o) => o.correct)) {
      await panel.locator('label', { hasText: option.text.md }).click();
    }
    await panel.getByRole('button', { name: /Check/ }).click();
  } else if (card.type === 'order_items' && kind === 'order_items') {
    const items = card.content.items.map((i) => i.md);
    for (const [position, text] of items.entries()) {
      const shown = await panel.locator('ol li .md').allInnerTexts();
      for (let at = shown.indexOf(text); at > position; at--) {
        await panel.getByRole('button', { name: `Move item ${at + 1} up` }).click();
      }
    }
    await panel.getByRole('button', { name: /Check/ }).click();
  } else if (card.type === 'match_pairs' && kind === 'match_pairs') {
    const rows = panel.locator('ul[aria-label="Pairs to match"] > li');
    expect(await rows.count()).toBe(card.content.pairs.length);
    for (let i = 0; i < card.content.pairs.length; i++) {
      const left = await rows.nth(i).locator('.md').innerText();
      const pair = card.content.pairs.find((p) => p.left.md === left);
      expect(pair, `no pair for ${left}`).toBeDefined();
      await rows
        .nth(i)
        .getByRole('combobox')
        .selectOption({ label: (pair as (typeof card.content.pairs)[number]).right.md });
    }
    await panel.getByRole('button', { name: /Check/ }).click();
  } else {
    throw new Error(`question kind ${kind} does not fit card type ${card.type}`);
  }
}

/** Resolves once the session has moved past the card whose progress text was `before` (or ended). */
const waitForAdvance = (page: Page, before: string) =>
  page.waitForFunction(
    (prev) => document.querySelector('[data-testid="study-progress"]')?.textContent !== prev,
    before,
  );

async function answerCurrent(page: Page, kinds: Set<Kind>): Promise<void> {
  const panel: Locator = page.locator('[data-question-kind]');
  await panel.waitFor();
  const before = await page.getByTestId('study-progress').innerText();
  const kind = (await panel.getAttribute('data-question-kind')) as Kind;
  kinds.add(kind);
  // Only the prompt: multiple-choice options sit outside it and would give the answer away.
  const shown = await panel.locator('.md').first().innerText();

  if (kind === 'flashcard') {
    await page.keyboard.press('Space');
    await expect(page.getByRole('group', { name: /how well/i })).toBeVisible();
    await page.keyboard.press('3');
    await waitForAdvance(page, before);
    return;
  }

  const card = cardFor(shown);
  expect(card, `no fixture card for question:\n${shown}`).toBeDefined();
  if (NATIVE_KINDS.includes(kind)) {
    await answerNative(panel, kind, card as Card);
    await expect(page.getByTestId('feedback')).toContainText('Correct');
    await page.keyboard.press('Enter');
    return;
  }
  const answers = blankedAnswers(card as Card, shown);
  expect(answers.length).toBeGreaterThan(0);

  if (kind === 'typing') {
    const inputs = panel.locator('input');
    expect(await inputs.count()).toBe(answers.length);
    for (const [i, answer] of answers.entries()) await inputs.nth(i).fill(answer);
    await inputs.first().press('Enter');
  } else {
    await panel
      .locator('button', { has: page.locator('span', { hasText: new RegExp(`^${answers[0]}$`) }) })
      .click();
  }
  await expect(page.getByTestId('feedback')).toContainText('Correct');
  await page.keyboard.press('Enter');
}

/** Answers questions until the session summary appears. */
async function studyUntilSummary(page: Page, kinds: Set<Kind>, max = 30): Promise<void> {
  const next = page.locator('[data-question-kind], [data-testid="session-summary"]').first();
  for (let i = 0; i < max; i++) {
    await next.waitFor();
    if (await page.getByTestId('session-summary').isVisible()) return;
    await answerCurrent(page, kinds);
  }
  throw new Error(`session did not finish within ${max} answers`);
}

test('import → study → backup → wipe → restore keeps everything identical @core', async ({
  page,
}) => {
  // ---- import through the UI file input
  await page.goto('/settings');
  await page.getByTestId('import-input').setInputFiles(FIXTURE_PATH);
  const importDialog = page.getByRole('dialog', { name: 'Import bundle' });
  await expect(importDialog.getByRole('row', { name: /^Cards/ }).getByRole('cell')).toHaveText([
    String(fixtureBundle.cards.length),
    '0',
    '0',
  ]);
  await importDialog.getByRole('button', { name: 'Import', exact: true }).click();
  await expect(importDialog).toBeHidden();
  await expect(page.getByTestId('count-cards')).toHaveText(String(fixtureBundle.cards.length));
  await expect(page.getByTestId('count-decks')).toHaveText('3');
  // Imported decks alone do not need a reminder: they can be imported again.
  await expect(page.getByTestId('backup-banner')).toBeHidden();

  // importing the same file again must not duplicate anything
  await page.getByTestId('import-input').setInputFiles(FIXTURE_PATH);
  await expect(importDialog.getByRole('row', { name: /^Cards/ }).getByRole('cell')).toHaveText([
    '0',
    '0',
    String(fixtureBundle.cards.length),
  ]);
  await importDialog.getByRole('button', { name: 'Import', exact: true }).click();
  await expect(importDialog).toBeHidden();
  await expect(page.getByTestId('count-cards')).toHaveText(String(fixtureBundle.cards.length));
  await expect(page.getByTestId('count-decks')).toHaveText('3');

  // ---- the home page lists only the top-level decks: the Synthetic folder (Alpha and Beta inside it) and Zeta
  await page.goto('/');
  await expect(page.getByTestId('deck-card')).toHaveCount(2);
  await expect(page.getByTestId('deck-card').filter({ hasText: 'Synthetic' })).toContainText(
    '20 cards',
  );
  await expect(page.getByTestId('deck-card').filter({ hasText: 'Zeta mixed types' })).toContainText(
    '10 cards',
  );
  await expect(page.getByTestId('stat-new')).toHaveText('20');

  // ---- one study session with typing and multiple-choice answers
  await page.getByRole('link', { name: 'Study all decks' }).click();
  await useSessionStyle(page, 'mixed');
  const kinds = new Set<Kind>();
  for (
    let i = 0;
    i < 40 && !(kinds.has('typing') && kinds.has('multiple_choice') && i >= 10);
    i++
  ) {
    await answerCurrent(page, kinds);
  }
  expect(kinds.has('typing') && kinds.has('multiple_choice')).toBe(true);
  await page.getByRole('button', { name: 'End session' }).click();
  await expect(page.getByTestId('session-summary')).toContainText('Accuracy');
  await expect(page.getByTestId('session-summary')).toContainText('100%');

  // ---- study the mixed-types deck: true/false, multi-select, order and match are asked as themselves
  await page.goto('/');
  await page.getByRole('link', { name: 'Zeta mixed types', exact: true }).click();
  await page
    .getByTestId('card-row')
    .filter({ hasText: 'Zeta multi-select:' })
    .getByRole('button', { name: /Edit card/ })
    .click();
  const importedEditor = page.getByRole('dialog', { name: 'Edit card (Multi-select)' });
  await expect(importedEditor.getByLabel('Question', { exact: true })).toHaveValue(
    'Zeta multi-select: which of these are synthetic colours?',
  );
  await importedEditor.getByRole('button', { name: 'Save changes' }).click();
  await expect(importedEditor).toBeHidden();
  await page.goto('/');
  await page.getByRole('link', { name: /Study deck Zeta mixed types/ }).click();
  await useSessionStyle(page, 'mixed');
  await studyUntilSummary(page, kinds);
  for (const kind of NATIVE_KINDS) expect(kinds.has(kind), `${kind} was never asked`).toBe(true);
  expect(kinds.has('flashcard')).toBe(true);

  const before = await readCounts(page);
  expect(before.cards).toBe(fixtureBundle.cards.length);
  expect(before.schedule).toBeGreaterThanOrEqual(20);
  expect(before.reviewLogs).toBeGreaterThanOrEqual(20);

  // ---- a study setting saved by the user travels with the backup
  await page.getByLabel('New cards per day').fill('7');
  await page.getByRole('button', { name: 'Save study settings' }).click();
  await expect(page.getByLabel('New cards per day')).toHaveValue('7');

  // ---- backup: the downloaded JSON is a valid bundle
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export backup' }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/^julia-studyfox-backup-\d{8}-\d{4}\.json$/);
  const backupPath = test.info().outputPath('backup.json');
  await download.saveAs(backupPath);
  const backup = readBundle(backupPath);
  expect(backup.source).toBe('app-backup');
  expect(backup.settings?.study?.newPerDay).toBe(7);
  expect(backup.cards).toHaveLength(before.cards);
  expect(backup.decks).toHaveLength(before.decks);
  expect(backup.schedule).toHaveLength(before.schedule);
  expect(backup.reviewLogs).toHaveLength(before.reviewLogs);
  await expect(page.getByTestId('backup-banner')).toBeHidden();

  // ---- wipe IndexedDB behind the app's back, then restore from the file
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const req = indexedDB.deleteDatabase('daz-gizmo');
        req.onsuccess = () => resolve();
        req.onerror = () => reject(req.error);
      }),
  );
  await page.goto('/settings');
  await page.reload();
  await expect(page.getByTestId('count-cards')).toHaveText('0');
  await expect(page.getByTestId('count-reviewLogs')).toHaveText('0');

  await page.getByTestId('restore-input').setInputFiles(backupPath);
  const restoreDialog = page.getByRole('dialog', { name: 'Restore from backup' });
  await expect(restoreDialog.getByTestId('import-counts')).toContainText('Cards');
  await expect(restoreDialog.getByTestId('restores-settings')).toBeVisible();
  await restoreDialog.getByRole('button', { name: 'Replace all data' }).click();
  await expect(restoreDialog).toBeHidden();

  // the form that was open during the restore shows the restored value without a reload
  await expect(page.getByLabel('New cards per day')).toHaveValue('7');

  const after = await readCounts(page);
  expect(after).toEqual(before);
  await expect(page.getByLabel('New cards per day')).toHaveValue('7');

  // restored data is usable: a deck opens and shows its cards
  await page.goto('/');
  await expect(page.getByTestId('deck-card')).toHaveCount(2);
  await openDeck(page, ['Synthetic', 'Alpha facts']);
  await expect(page.getByTestId('card-row')).toHaveCount(12);
});

test('author native card types, study them, and restore their backup', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'New deck' }).click();
  const deckDialog = page.getByRole('dialog', { name: 'New deck' });
  await deckDialog.getByLabel('Title').fill('Authored cards');
  await deckDialog.getByRole('button', { name: 'Create deck' }).click();
  await page.getByRole('link', { name: 'Authored cards', exact: true }).click();

  const add = async (type: string) => {
    await page.getByRole('button', { name: 'Add card' }).click();
    const dialog = page.getByRole('dialog', { name: 'Add card' });
    await dialog.getByLabel('Card type').selectOption(type);
    return dialog;
  };
  const save = async (dialog: Locator) => {
    await dialog.getByRole('button', { name: 'Save card' }).click();
    await expect(dialog).toBeHidden();
  };

  let dialog = await add('true_false');
  await dialog.getByLabel('Statement', { exact: true }).fill('Earth is round');
  await dialog.getByLabel('Correct answer').selectOption('true');
  await save(dialog);

  dialog = await add('multi_select');
  await dialog.getByLabel('Question', { exact: true }).fill('Pick colours');
  await dialog.getByLabel('Option 1', { exact: true }).fill('Red');
  await dialog.getByLabel('Option 2', { exact: true }).fill('Desk');
  await dialog.getByLabel('Option 1 is correct').check();
  await save(dialog);

  dialog = await add('order_items');
  await dialog.getByLabel('Prompt', { exact: true }).fill('Order steps');
  await dialog.getByLabel('Item 1', { exact: true }).fill('Second');
  await dialog.getByLabel('Item 2', { exact: true }).fill('First');
  await dialog.getByRole('button', { name: 'Move item 2 up' }).click();
  await save(dialog);

  dialog = await add('match_pairs');
  await dialog.getByLabel('Prompt (optional)', { exact: true }).fill('Match things');
  await dialog.getByLabel('Pair 1 left', { exact: true }).fill('Sun');
  await dialog.getByLabel('Pair 1 right', { exact: true }).fill('Star');
  await dialog.getByLabel('Pair 2 left', { exact: true }).fill('Earth');
  await dialog.getByLabel('Pair 2 right', { exact: true }).fill('Planet');
  await save(dialog);
  await expect(page.getByTestId('card-row')).toHaveCount(4);

  await page
    .getByTestId('card-row')
    .filter({ hasText: 'Earth is round' })
    .getByRole('button', { name: /Edit card/ })
    .click();
  const edit = page.getByRole('dialog', { name: 'Edit card (True / false)' });
  await edit.getByLabel('Statement', { exact: true }).fill('Earth is spherical');
  await edit.getByRole('button', { name: 'Save changes' }).click();
  await expect(edit).toBeHidden();

  await page.goto('/settings');
  const firstDownload = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export backup' }).click();
  const firstPath = test.info().outputPath('authored-before-study.json');
  await (await firstDownload).saveAs(firstPath);
  const authored = readBundle(firstPath).cards;
  expect(authored).toHaveLength(4);

  await page.goto('/');
  await page.getByRole('link', { name: /Study deck Authored cards/ }).click();
  await useSessionStyle(page, 'mixed');
  const kinds = new Set<string>();
  for (let i = 0; i < 4; i++) {
    const panel = page.locator('[data-question-kind]');
    await panel.waitFor();
    const kind = (await panel.getAttribute('data-question-kind')) as Kind;
    kinds.add(kind);
    const shown = await panel.locator('.md').first().innerText();
    const card = authored.find((c) => shown.includes(textOf(c)));
    expect(card).toBeDefined();
    await answerNative(panel, kind, card as Card);
    await expect(page.getByTestId('feedback')).toContainText('Correct');
    await page.keyboard.press('Enter');
  }
  await expect(page.getByTestId('session-summary')).toContainText('100%');
  expect([...kinds].sort()).toEqual([...NATIVE_KINDS].sort());

  await page.goto('/settings');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export backup' }).click();
  const backupPath = test.info().outputPath('authored-after-study.json');
  await (await download).saveAs(backupPath);
  const backup = readBundle(backupPath);
  expect(backup.cards).toEqual(authored);
  expect(backup.reviewLogs).toHaveLength(4);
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
  await expect(page.getByTestId('count-cards')).toHaveText('4');
  await expect(page.getByTestId('count-reviewLogs')).toHaveText('4');
  const restoredDownload = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export backup' }).click();
  const restoredPath = test.info().outputPath('authored-restored.json');
  await (await restoredDownload).saveAs(restoredPath);
  const restored = readBundle(restoredPath);
  expect(restored.cards).toEqual(backup.cards);
  expect(restored.reviewLogs).toEqual(backup.reviewLogs);
});

test('Delete all data leaves a safety copy that undoes it, and a replace-restore offers one', async ({
  page,
}) => {
  await importBundleThroughUi(page);
  const before = await readCounts(page);
  await expect(page.getByTestId('safety-empty')).toBeVisible();

  await page.getByRole('button', { name: 'Delete all data…' }).click();
  const danger = page.getByRole('dialog', { name: 'Delete all data?' });
  await danger.getByLabel('Type DELETE to confirm').fill('DELETE');
  await danger.getByRole('button', { name: 'Delete everything' }).click();
  await expect(danger).toBeHidden();
  await expect(page.getByTestId('count-cards')).toHaveText('0');

  const copies = page.getByTestId('safety-copies').getByRole('listitem');
  await expect(copies).toHaveCount(1);
  await expect(copies.first()).toContainText('before deleting all data');
  await copies.first().getByRole('button', { name: 'Restore this copy' }).click();
  const confirm = page.getByRole('dialog', { name: 'Restore this safety copy?' });
  await confirm.getByRole('button', { name: 'Restore this copy' }).click();
  await expect(confirm).toBeHidden();
  await expect(page.getByTestId('count-cards')).toHaveText(String(before.cards));
  expect(await readCounts(page)).toEqual(before);

  await page.getByTestId('restore-input').setInputFiles(FIXTURE_PATH);
  const restore = page.getByRole('dialog', { name: 'Restore from backup' });
  await expect(restore.getByTestId('safety-note')).toBeVisible();
  await restore.getByRole('button', { name: 'Replace all data' }).click();
  await expect(restore).toBeHidden();
  await expect(page.getByTestId('count-cards')).toHaveText(String(before.cards));
  // The library already matched the newest copy, so no second copy of the same data was written.
  await expect(copies).toHaveCount(1);
});
