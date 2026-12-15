import { type Locator, type Page } from '@playwright/test';
import { highlightsOf } from '@julia-studyfox/core';
import { fixtureBundle, importBundleThroughUi, readCounts } from './support/app.ts';
import { expect, test } from './support/test.ts';

// Every input below is a key press: no click, fill or selectOption once the session has started.

const BETA = 'deck-beta';
const betaCards = fixtureBundle.cards.filter((c) => c.deckId === BETA);

/** The highlights a fill-the-blanks question hides, in reading order, found by the card's "Beta fact N:" label. */
function hiddenAnswers(shown: string): string[] {
  const card = betaCards.find(
    (c) => c.type === 'fill_blanks' && shown.includes(`${c.content.text.md.split(':')[0]}:`),
  );
  if (card?.type !== 'fill_blanks') throw new Error(`no Beta card for question:\n${shown}`);
  return highlightsOf(card.content.text.md).filter((h) => !shown.includes(h));
}

const isFocused = (locator: Locator) => locator.evaluate((el) => el === document.activeElement);

/** Presses Tab until `target` has focus, proving it is reachable from the keyboard. */
async function tabTo(page: Page, target: Locator, max = 60): Promise<void> {
  for (let i = 0; i < max; i++) {
    if (await isFocused(target)) return;
    await page.keyboard.press('Tab');
  }
  throw new Error(`Tab never reached ${target.toString()}`);
}

const panel = (page: Page) => page.locator('[data-question-kind]');
const progress = (page: Page) => page.getByTestId('study-progress');

/** Answers a typing or multiple-choice question; `correct: false` gives a wrong answer on purpose. */
async function answerTypedOrChoice(page: Page, correct: boolean): Promise<void> {
  const question = panel(page);
  const kind = await question.getAttribute('data-question-kind');
  const answers = hiddenAnswers(await question.locator('.md').first().innerText());
  expect(answers.length).toBeGreaterThan(0);

  if (kind === 'typing') {
    // The first blank has focus already; Tab moves to the next one and Enter checks.
    for (const [i, answer] of answers.entries()) {
      if (i > 0) await page.keyboard.press('Tab');
      await page.keyboard.type(correct ? answer : 'wrong');
    }
    await page.keyboard.press('Enter');
  } else {
    expect(kind).toBe('multiple_choice');
    const options = await question
      .locator('ul[aria-label="Answer options"] li span')
      .allInnerTexts();
    const right = options.indexOf(answers[0] as string);
    expect(right, `answer ${answers[0]} among ${options.join(', ')}`).toBeGreaterThanOrEqual(0);
    const chosen = correct ? right : (right + 1) % options.length;
    await page.keyboard.press(String(chosen + 1));
  }
  await expect(page.getByTestId('feedback')).toContainText(correct ? /^✓ Correct/ : 'Incorrect');
}

test('a whole session by keyboard: answer, undo, switch style, rate 1–4, then summary and streak', async ({
  page,
}) => {
  await importBundleThroughUi(page);
  await page.goto('/');
  await expect(page.getByTestId('stat-streak')).toHaveText('78');

  // Flashcards are the default; this session starts in Mixed, saved before the session begins.
  await page.goto('/settings');
  await page.getByLabel('Question style').selectOption('mixed');
  await page.getByRole('button', { name: 'Save study settings' }).click();
  await expect(page.getByText('Study settings saved')).toBeVisible();

  await page.goto(`/study/${BETA}`);
  await expect(progress(page)).toHaveText(`0 of ${betaCards.length} · 8 left (0 due, 8 new)`);
  let answered = 0;
  let correct = 0;

  // Mixed: the first card is a typing or multiple-choice question.
  await answerTypedOrChoice(page, true);
  answered++;
  correct++;
  await page.keyboard.press('Enter');
  await expect(progress(page)).toContainText(`1 of ${betaCards.length}`);

  // A wrong answer, taken back with Ctrl/Cmd+Z from the feedback, then answered again.
  await answerTypedOrChoice(page, false);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(page.getByText('Undid your last answer')).toBeVisible();
  await expect(progress(page)).toContainText(`1 of ${betaCards.length}`);
  await answerTypedOrChoice(page, true);
  answered++;
  correct++;
  await page.keyboard.press('Enter');
  await expect(progress(page)).toContainText(`2 of ${betaCards.length}`);

  // Switch to flashcards for the rest of the session: Tab to Style, Enter, Tab to the select, type ahead, Escape.
  const style = page.getByRole('button', { name: /Style/ });
  await tabTo(page, style);
  await page.keyboard.press('Enter');
  await expect(style).toHaveAttribute('aria-expanded', 'true');
  const select = page.getByLabel('Question style');
  await tabTo(page, select);
  await page.keyboard.type('Flashcards');
  await expect(select).toHaveValue('flashcard');
  await expect(panel(page)).toHaveAttribute('data-question-kind', 'flashcard');
  await page.keyboard.press('Escape');
  await expect(style).toHaveAttribute('aria-expanded', 'false');
  await expect(select).toBeHidden();
  expect(await isFocused(style)).toBe(true);

  // Space shows the answer and 1–4 rate it; every rating is used once, then Good until the queue is empty.
  const ratings = ['1', '2', '4'];
  const rated = page.getByRole('group', { name: /how well/i });
  const summary = page.getByTestId('session-summary');
  for (let guard = 0; !(await summary.isVisible()); guard++) {
    expect(guard, 'the session should finish').toBeLessThan(30);
    await expect(panel(page)).toHaveAttribute('data-question-kind', 'flashcard');
    const before = await progress(page).innerText();
    await page.keyboard.press('Space');
    await expect(rated).toBeVisible();
    await expect(style).toHaveAttribute('aria-expanded', 'false');
    const rating = ratings.shift() ?? '3';
    await page.keyboard.press(rating);
    answered++;
    if (rating !== '1') correct++;
    // Resolves when the progress line changes, or is gone because the summary replaced it.
    await page.waitForFunction(
      (prev) => document.querySelector('[data-testid="study-progress"]')?.textContent !== prev,
      before,
    );
  }

  const stat = (label: string) =>
    summary.locator('div', { has: page.getByText(label) }).locator('dd');
  await expect(summary.getByRole('heading')).toHaveText('Session complete');
  await expect(stat('Answered')).toHaveText(String(answered));
  await expect(stat('Cards')).toHaveText(String(betaCards.length));
  await expect(stat('Accuracy')).toHaveText(`${Math.round((correct / answered) * 100)}%`);

  await page.goto('/');
  await expect(page.getByTestId('stat-streak')).toHaveText('79');
  await expect(page.getByText('extended today')).toBeVisible();
  await expect(page.getByTestId('heatmap-day').last()).toHaveAttribute(
    'aria-label',
    new RegExp(`: ${answered} reviews$`),
  );
  const counts = await readCounts(page);
  expect(counts.reviewLogs).toBe(answered);
  expect(counts.schedule).toBe(betaCards.length);
});
