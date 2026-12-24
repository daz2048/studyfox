import { expect, test } from './support/test.ts';

const LONG = 'Konstantynopolitanczykowianeczka the Brave';

test('a chosen name shows in the sidebar, the avatar, the tab title, Home and Profile, shortened where space is tight', async ({
  page,
}) => {
  await page.goto('/settings');
  await page.getByLabel('Name', { exact: true }).fill(LONG);
  await expect(page.getByTestId('name-warning')).toContainText('Konstantynop…');
  await expect(page.getByText('Names are kept to 40 characters')).toBeVisible();
  await page.getByRole('button', { name: 'Save name' }).click();

  await expect(page.getByTestId('brand-name')).toContainText('Konstantynop…');
  await expect(page.getByTestId('avatar')).toHaveText('K');
  await expect(page).toHaveTitle(/^Konstantynop… Studyfox/);

  await page.goto('/');
  await expect(page.getByTestId('greeting')).toContainText('Hi,');
  await expect(page.getByTestId('home-name')).toBeVisible();
  await page.goto('/profile');
  await expect(page.getByTestId('profile-title')).toHaveText('Konstantynop…’s profile');

  await page.reload();
  await expect(page.getByTestId('brand-name')).toContainText('Konstantynop…');
  await page.goto('/settings');
  await page.getByRole('button', { name: 'Use the default' }).click();
  await expect(page.getByTestId('brand-name')).toHaveText('Julia Studyfox');
  await expect(page).toHaveTitle(/^Julia Studyfox/);
});

test('a long name never makes the phone layout scroll sideways @mobile', async ({ page }) => {
  await page.goto('/settings');
  await page.getByLabel('Name', { exact: true }).fill('W'.repeat(40));
  await page.getByRole('button', { name: 'Save name' }).click();
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue('W'.repeat(40));
  // Leaving before the save lands would test the default name instead.
  await expect(page.getByTestId('avatar')).toHaveText('W');
  for (const path of ['/', '/profile']) {
    await page.goto(path);
    await expect(page.getByTestId('mascot')).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow, path).toBeLessThanOrEqual(0);
  }
  // Holds whatever the fonts: the title wraps inside its header rather than running to the screen edge.
  const titleFits = await page
    .getByTestId('profile-title')
    .evaluate(
      (title) =>
        title.getBoundingClientRect().right <=
        (title.closest('header')?.getBoundingClientRect().right ?? 0) + 0.5,
    );
  expect(titleFits).toBe(true);
  await page.getByRole('button', { name: 'Open menu' }).click();
  const brand = page.getByTestId('brand-name');
  const box = await brand.boundingBox();
  expect(box?.width ?? 0).toBeLessThanOrEqual(256);
});
