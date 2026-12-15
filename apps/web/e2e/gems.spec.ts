import { expect, test } from './support/test.ts';

test('gems start at the Gizmo balance, buy power-ups and looks, and can be hidden', async ({
  page,
}) => {
  await page.goto('/');
  const chip = page.getByTestId('gem-chip');
  await expect(chip).toHaveAccessibleName('Gems: 3555');

  await page.getByTestId('streak-chip').click();
  await expect(page.getByTestId('streak-protection')).toContainText(
    'Streak freezes: 1 · Streak repairs: 0.',
  );
  await page.keyboard.press('Escape');

  await chip.click();
  await expect(page).toHaveURL(/\/gems$/);
  const balance = page.getByTestId('gem-balance');
  await expect(balance).toHaveText('3,555');
  await expect(page.getByTestId('quest-answers')).toContainText('Answer 25 questions today');

  const spend = page.getByRole('dialog', { name: 'Spend gems?' });
  await page.getByRole('button', { name: 'Buy ×5 Hints for 75 gems' }).click();
  await spend.getByRole('button', { name: 'Spend' }).click();
  await expect(page.getByText('Bought: ×5 Hints')).toBeVisible();
  await expect(page.getByTestId('owned-hint')).toHaveText('You have: 5');
  await expect(balance).toHaveText('3,480');

  await page.getByRole('button', { name: 'Buy Sunset for 400 gems' }).click();
  await spend.getByRole('button', { name: 'Spend' }).click();
  await expect(page.getByTestId('look-sunset')).toContainText('Owned');
  await expect(balance).toHaveText('3,080');
  await expect(page.getByRole('button', { name: 'Buy Lavender for 400 gems' })).toBeEnabled();

  await page.goto('/settings');
  await expect(
    page.getByRole('link', { name: 'Lavender: locked, unlock for 400 gems' }),
  ).toBeVisible();
  await page.getByRole('radio', { name: 'Sunset' }).check({ force: true });
  await expect(page.locator('html')).toHaveAttribute('data-palette', 'sunset');

  await page.getByRole('checkbox', { name: /Show gems, quests and hints/ }).uncheck();
  await expect(page.getByTestId('gem-chip')).toBeHidden();
  await expect(page.getByRole('link', { name: /Lavender: locked/ })).toBeHidden();
  await page.goto('/gems');
  await expect(page.getByText('Gems are switched off.')).toBeVisible();
});

test('the developer phrase adds gems, which unlock a locked mascot', async ({ page }) => {
  await page.goto('/settings');
  await page.getByRole('button', { name: /^Show all \d+ mascots$/ }).click();
  const locked = page.getByRole('link', { name: 'Rocket bunny: locked, unlock for 400 gems' });
  await expect(locked).toBeVisible();
  await expect(page.getByRole('radio', { name: 'Rocket bunny' })).toHaveCount(0);
  await locked.click();
  await expect(page).toHaveURL(/\/gems#looks-heading$/);

  const dev = page.getByTestId('dev-gems');
  // The phrase is only heard once the page has rendered, so wait for it before typing.
  await expect(page.getByTestId('gem-balance')).toBeVisible();
  await expect(dev).toBeHidden();
  await page.keyboard.type('studyfoxdev');
  await dev.getByRole('button', { name: /^Add 1,?000 gems$/ }).click();
  await expect(page.getByTestId('gem-balance')).toHaveText(/^4,?555$/);

  await page.getByRole('button', { name: 'Buy Rocket bunny for 400 gems' }).click();
  await page
    .getByRole('dialog', { name: 'Spend gems?' })
    .getByRole('button', { name: 'Spend' })
    .click();
  await expect(page.getByTestId('look-mascot-rocket-bunny')).toContainText('Owned');

  await page.goto('/settings');
  await page.getByRole('button', { name: /^Show all \d+ mascots$/ }).click();
  await page.getByRole('radio', { name: 'Rocket bunny' }).click({ force: true });
  await expect(page.getByRole('radio', { name: 'Rocket bunny' })).toBeChecked();
  await page.goto('/');
  await expect(page.getByTestId('mascot')).toHaveAttribute('data-mascot', 'builtin:rocket-bunny');
});
