import { importBundleThroughUi, rate } from './support/app.ts';
import { expect, test } from './support/test.ts';

const ALPHA = 'deck-alpha';

test('study history: a session shows up, opens answer by answer, and its mistake can be restudied', async ({
  page,
}) => {
  await importBundleThroughUi(page);

  await page.goto(`/study/${ALPHA}`);
  await rate(page, '1');
  await rate(page, '3');
  await rate(page, '3');
  await page.getByRole('button', { name: 'End session' }).click();
  await expect(page.getByTestId('session-summary')).toBeVisible();

  await page.getByRole('link', { name: 'Study history' }).click();
  await expect(page).toHaveURL(/\/history$/);
  await expect(page.getByRole('heading', { name: 'Study history', level: 1 })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Today' })).toBeVisible();
  const session = page.getByTestId('history-session');
  await expect(session).toHaveCount(1);
  await expect(session).toContainText('3 answers');
  await expect(session).toContainText('1 to restudy');
  await expect(page.getByTestId('calendar-summary')).toHaveText('3 reviews on 1 day');

  await session.getByRole('link').click();
  await expect(page).toHaveURL(/\/history\/session\/\d+$/);
  const answers = page.getByTestId('session-answer');
  await expect(answers).toHaveCount(3);
  await expect(answers.first()).toHaveAttribute('data-correct', 'false');

  await page.getByRole('button', { name: 'Restudy 1 mistake' }).click();
  await expect(page).toHaveURL(/\/study\/cards$/);
  // Easy, so the card leaves learning and is not asked again in this session.
  await rate(page, '4');
  await expect(page.getByTestId('session-summary')).toBeVisible();
  await page.getByRole('button', { name: 'Back to study history' }).click();

  // The restudy came within minutes, so it belongs to the same session, which now has no mistake left.
  await expect(page).toHaveURL(/\/history\/session\/\d+$/);
  await expect(answers).toHaveCount(4);
  await expect(page.getByRole('button', { name: /^Restudy/ })).toHaveCount(0);

  await page.getByRole('link', { name: 'Back to study history' }).click();
  await page.getByRole('link', { name: 'Trouble cards' }).click();
  await expect(page.getByTestId('trouble-card')).toHaveCount(1);
  await expect(page.getByTestId('trouble-card')).toContainText('Missed 1 of 2');

  await page.goto(`/decks/${ALPHA}`);
  await page
    .getByTestId('card-row')
    .first()
    .getByRole('button', { name: /^History/ })
    .click();
  const dialog = page.getByRole('dialog', { name: 'Card history' });
  await expect(dialog.getByTestId('card-reviews').getByRole('listitem')).toHaveCount(2);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
});
