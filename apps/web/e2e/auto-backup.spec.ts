import { type Page } from '@playwright/test';
import { importBundleThroughUi, rate } from './support/app.ts';
import {
  FOLDER,
  backUpNow,
  linkTheFolder,
  setsOnDisk,
  standInForAFolder,
  storedSetting,
} from './support/backupFolder.ts';
import { expect, test } from './support/test.ts';

/**
 * Automatic backups, with the browser's clock under the test's control: a day passes in one call, and no test
 * waits for real time. A folder in the origin-private file system stands in for the picker (see the support module),
 * so nothing on the real disk is touched. Playwright replays clock changes into every new page of the context, so a
 * reload or a second tab sees the same fake time.
 */
const DAY_MS = 86_400_000;
const T0 = Date.UTC(2026, 11, 1, 9, 0, 0);

test.use({ fsAccess: true });

test.beforeEach(async ({ page, context }) => {
  await standInForAFolder(page);
  await context.clock.install({ time: T0 });
});

/** Moves the clock a day forward and a bit, then opens Settings on a freshly loaded page. */
async function reopenALaterDay(page: Page, days = 1.05) {
  await page.context().clock.setSystemTime(T0 + days * DAY_MS);
  await page.goto('/settings');
  await expect(page.getByTestId('count-cards')).toBeVisible();
}

/** Jumps the clock until the check that follows opening the app has run, whatever the page's start-up timing. */
async function waitForSets(page: Page, count: number) {
  await expect
    .poll(async () => {
      await page.context().clock.fastForward(1_000);
      return (await setsOnDisk(page)).length;
    })
    .toBe(count);
}

async function createDeckThroughUi(page: Page, title: string) {
  await page.goto('/');
  await page.getByRole('button', { name: 'New deck' }).click();
  const dialog = page.getByRole('dialog', { name: 'New deck' });
  await dialog.getByLabel('Title').fill(title);
  await dialog.getByRole('button', { name: 'Create deck' }).click();
  await expect(dialog).toBeHidden();
}

test('backs up by itself when the app opens, and again after a study session', async ({ page }) => {
  await importBundleThroughUi(page);
  await linkTheFolder(page);
  await page.reload();
  await waitForSets(page, 1);
  const [first] = await setsOnDisk(page);
  expect(first).toMatchObject({ reason: 'auto' });
  await expect(page.getByTestId('last-verified-backup')).toBeVisible();

  // A session that ends more than five minutes after that backup is backed up shortly after its summary, not a day later.
  await page.context().clock.fastForward('06:00');
  await page.goto('/study/deck-alpha');
  await rate(page, '1');
  await rate(page, '3');
  await page.getByRole('button', { name: 'End session' }).click();
  await expect(page.getByTestId('session-summary')).toBeVisible();
  expect(await setsOnDisk(page)).toHaveLength(1);

  await page.context().clock.fastForward('00:21');
  await waitForSets(page, 2);
  const [, second] = await setsOnDisk(page);
  expect(second?.reason).toBe('auto');
  expect(second?.counts.reviewLogs).toBeGreaterThan(first?.counts.reviewLogs ?? Infinity);
});

test('writes one set when the app opens a day later in two tabs at once', async ({
  page,
  context,
}) => {
  await importBundleThroughUi(page);
  await linkTheFolder(page);
  await backUpNow(page);
  await waitForSets(page, 1);
  await createDeckThroughUi(page, 'Added since the last backup');

  await context.clock.setSystemTime(T0 + 1.05 * DAY_MS);
  const other = await context.newPage();
  await Promise.all([page.goto('/settings'), other.goto('/settings')]);
  await waitForSets(page, 2);
  // The second tab has had its turn by now: it finds the data already backed up.
  await page.waitForTimeout(1_500);
  await context.clock.fastForward(4_000);
  await page.waitForTimeout(1_000);

  const sets = await setsOnDisk(page);
  expect(sets).toHaveLength(2);
  expect(sets[1]).toMatchObject({ reason: 'auto' });
  expect((sets[1]?.createdAt ?? 0) - (sets[0]?.createdAt ?? 0)).toBeGreaterThan(DAY_MS);
});

test('pauses while the folder needs permission, and goes on after Reconnect', async ({ page }) => {
  await importBundleThroughUi(page);
  await linkTheFolder(page);
  await backUpNow(page);
  await waitForSets(page, 1);
  await createDeckThroughUi(page, 'Added since the last backup');

  await page.evaluate(() => localStorage.setItem('e2e.folderPermission', 'prompt'));
  await reopenALaterDay(page);
  const banner = page.getByTestId('backup-banner');
  await expect(banner).toContainText(`“${FOLDER}” is disconnected`);
  await expect(page.getByTestId('auto-backup-paused')).toContainText('Paused until you reconnect');
  await page.context().clock.fastForward('00:10');
  await page.waitForTimeout(1_000);
  expect(await setsOnDisk(page)).toHaveLength(1);

  await banner.getByRole('button', { name: 'Reconnect folder' }).click();
  await expect(page.getByTestId('auto-backup-paused')).toHaveCount(0);
  // The next 15-minute check finds the folder writable and the data a day newer than its newest set.
  await page.context().clock.fastForward('15:00');
  await waitForSets(page, 2);
  expect((await setsOnDisk(page))[1]).toMatchObject({ reason: 'auto' });
});

test('can be switched off, and stays off after a reload', async ({ page }) => {
  await importBundleThroughUi(page);
  await linkTheFolder(page);
  const card = page.getByTestId('auto-backup');
  const toggle = card.getByRole('checkbox', { name: /Back up automatically/ });
  await expect(toggle).toBeChecked();
  await expect(card.getByLabel('At most once every')).toHaveValue('day');
  await card.getByLabel('At most once every').selectOption('week');
  await toggle.uncheck();
  await expect(card.getByLabel('At most once every')).toHaveCount(0);
  // The write must be stored before the page is left, or the reload would test the default.
  await expect
    .poll(() => storedSetting(page, 'backup.auto'))
    .toEqual({ enabled: false, interval: 'week' });

  await reopenALaterDay(page, 8);
  await expect(toggle).not.toBeChecked();
  await page.context().clock.fastForward('00:10');
  await page.waitForTimeout(1_000);
  expect(await setsOnDisk(page)).toHaveLength(0);

  await toggle.check();
  await expect(card.getByLabel('At most once every')).toHaveValue('week');
  await expect
    .poll(() => storedSetting(page, 'backup.auto'))
    .toEqual({ enabled: true, interval: 'week' });
  await page.reload();
  await waitForSets(page, 1);
  expect((await setsOnDisk(page))[0]).toMatchObject({ reason: 'auto' });
});

test('shows why a backup failed, and stops showing it once another folder is chosen', async ({
  page,
}) => {
  await importBundleThroughUi(page);
  await linkTheFolder(page);
  await backUpNow(page);
  await waitForSets(page, 1);

  // The folder is deleted behind the app's back, as when a drive is unplugged.
  await page.evaluate(async (folder) => {
    await (await navigator.storage.getDirectory()).removeEntry(folder, { recursive: true });
  }, FOLDER);
  await reopenALaterDay(page);
  const banner = page.getByTestId('backup-banner');
  await expect
    .poll(async () =>
      page
        .context()
        .clock.fastForward(1_000)
        .then(() => banner.isVisible()),
    )
    .toBe(true);
  await expect(banner).toContainText('Your last backup attempt failed.');
  await expect(banner).toContainText(`The folder “${FOLDER}” could not be found.`);
  await expect(banner.getByRole('button', { name: 'Try again' })).toBeVisible();

  // Choosing the folder again (the stand-in picker creates it) ends a failure that was about the old one.
  await page.getByTestId('backup-folder').getByRole('button', { name: 'Change folder…' }).click();
  await expect(page.getByText(`Backups will be saved to “${FOLDER}”.`)).toBeVisible();
  await expect(banner).toBeHidden();

  // A backup that works from then on is not held up by the earlier failure.
  await backUpNow(page);
  await waitForSets(page, 1);
  await expect(banner).toBeHidden();
});
