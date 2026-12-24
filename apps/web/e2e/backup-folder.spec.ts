import { createHash } from 'node:crypto';
import { type Page } from '@playwright/test';
import { importBundleThroughUi, readCounts } from './support/app.ts';
import { expect, test } from './support/test.ts';

const FOLDER = 'e2e-backup-folder';

/**
 * Headless Chromium cannot drive the real folder picker, so a folder in the origin-private file system stands in
 * for it: `showDirectoryPicker` returns that directory, and a localStorage key lets a test make the browser
 * forget write permission, as it does between visits. Nothing on the real disk is touched.
 */
async function standInForAFolder(page: Page) {
  await page.addInitScript((folder) => {
    Reflect.deleteProperty(window, 'showSaveFilePicker');
    (
      window as unknown as { showDirectoryPicker: () => Promise<FileSystemDirectoryHandle> }
    ).showDirectoryPicker = async () =>
      (await navigator.storage.getDirectory()).getDirectoryHandle(folder, { create: true });
    const handle = FileSystemHandle.prototype as unknown as Record<string, () => Promise<string>>;
    handle['queryPermission'] = async () =>
      localStorage.getItem('e2e.folderPermission') ?? 'granted';
    handle['requestPermission'] = async () => {
      localStorage.setItem('e2e.folderPermission', 'granted');
      return 'granted';
    };
  }, FOLDER);
}

/** Every file in the linked folder's backups subfolder, by name. */
async function backupsOnDisk(page: Page): Promise<Record<string, string>> {
  return page.evaluate(async (folder) => {
    const root = await navigator.storage.getDirectory();
    const dir = await (await root.getDirectoryHandle(folder)).getDirectoryHandle('backups');
    const files: Record<string, string> = {};
    for await (const name of dir.keys()) {
      files[name] = await (await (await dir.getFileHandle(name)).getFile()).text();
    }
    return files;
  }, FOLDER);
}

async function linkTheFolder(page: Page) {
  await page.goto('/settings');
  const card = page.getByTestId('backup-folder');
  await expect(card.getByTestId('backup-folder-status')).toHaveText('No backup folder chosen.');
  await card.getByRole('button', { name: 'Choose backup folder…' }).click();
  await expect(card.getByTestId('backup-folder-status')).toContainText(`“${FOLDER}”`);
}

test.describe('with a folder picker', () => {
  test.use({ fsAccess: true });
  test.beforeEach(({ page }) => standInForAFolder(page));

  test('links a folder, backs up into it without a dialog, and stays linked after a reload', async ({
    page,
  }) => {
    await importBundleThroughUi(page);
    await linkTheFolder(page);

    await page.getByTestId('backup-folder').getByRole('button', { name: 'Back up now' }).click();
    await expect(page.getByText(`to “${FOLDER}” as`)).toBeVisible();
    await expect(page.getByTestId('last-verified-backup')).toBeVisible();

    const files = await backupsOnDisk(page);
    const names = Object.keys(files);
    expect(names).toHaveLength(2);
    const manifestName = names.find((name) => name.endsWith('.manifest.json')) ?? '';
    const manifest = JSON.parse(files[manifestName] ?? '') as {
      bundle: { file: string; bytes: number; sha256: string };
      verified: { readBack: boolean };
    };
    const bundleText = files[manifest.bundle.file] ?? '';
    expect(manifest.verified.readBack).toBe(true);
    expect(manifest.bundle.sha256).toBe(createHash('sha256').update(bundleText).digest('hex'));
    expect(JSON.parse(bundleText)).toMatchObject({ source: 'app-backup' });

    // Export backup stays the manual save: a download, and nothing more in the folder.
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Export backup' }).click();
    expect((await download).suggestedFilename()).toMatch(/^julia-studyfox-backup-/);
    expect(Object.keys(await backupsOnDisk(page))).toHaveLength(2);

    await page.reload();
    await expect(page.getByTestId('backup-folder-status')).toContainText(`“${FOLDER}”`);
    await expect(
      page.getByTestId('backup-folder').getByRole('button', { name: 'Back up now' }),
    ).toBeVisible();
  });

  test('asks to reconnect when permission lapses, and Reconnect restores it', async ({ page }) => {
    await importBundleThroughUi(page);
    await linkTheFolder(page);
    await page.getByTestId('backup-folder').getByRole('button', { name: 'Back up now' }).click();
    await expect(page.getByTestId('last-verified-backup')).toBeVisible();
    await expect(page.getByTestId('backup-banner')).toBeHidden();

    await page.evaluate(() => localStorage.setItem('e2e.folderPermission', 'prompt'));
    await page.reload();
    const banner = page.getByTestId('backup-banner');
    await expect(banner).toContainText(`“${FOLDER}” is disconnected`);
    const card = page.getByTestId('backup-folder');
    await expect(card.getByTestId('backup-folder-status')).toContainText('needs your permission');
    await expect(card.getByRole('button', { name: 'Back up now' })).toHaveCount(0);

    await banner.getByRole('button', { name: 'Reconnect folder' }).click();
    await expect(banner).toBeHidden();
    await expect(card.getByTestId('backup-folder-status')).toContainText('Saving backups to');
    await expect(card.getByRole('button', { name: 'Back up now' })).toBeVisible();
  });

  test('keeps the folder link when all data is deleted', async ({ page }) => {
    await importBundleThroughUi(page);
    await linkTheFolder(page);

    await page.getByRole('button', { name: 'Delete all data…' }).click();
    const danger = page.getByRole('dialog', { name: 'Delete all data?' });
    await danger.getByLabel('Type DELETE to confirm').fill('DELETE');
    await danger.getByRole('button', { name: 'Delete everything' }).click();
    await expect(danger).toBeHidden();
    await expect(page.getByTestId('count-cards')).toHaveText('0');
    await expect(page.getByTestId('backup-folder-status')).toContainText(`“${FOLDER}”`);

    await page.reload();
    expect((await readCounts(page)).cards).toBe(0);
    await expect(page.getByTestId('backup-folder-status')).toContainText(`“${FOLDER}”`);
  });
});

test.describe('in a browser without a folder picker', () => {
  test('says so and keeps the manual export', async ({ page }) => {
    await page.goto('/settings');
    await expect(page.getByTestId('backup-folder-unsupported')).toContainText('Chrome or Edge');
    await expect(page.getByRole('button', { name: 'Choose backup folder…' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Export backup' })).toBeVisible();
  });
});
