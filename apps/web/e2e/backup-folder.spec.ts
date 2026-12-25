import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { type Page } from '@playwright/test';
import { fixtureBundle, importBundleThroughUi, readCounts } from './support/app.ts';
import { expect, test } from './support/test.ts';

const FOLDER = 'e2e-backup-folder';
// The same 1x1 PNG the unit tests use; a card with it is the "pasted image".
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==',
  'base64',
);
const PNG_ID = createHash('sha256').update(PNG).digest('hex');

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

/** The linked folder's media subfolder: each file's size, checksum and last write time. */
async function mediaOnDisk(
  page: Page,
): Promise<Record<string, { size: number; sha256: string; modified: number }>> {
  return page.evaluate(async (folder) => {
    const files: Record<string, { size: number; sha256: string; modified: number }> = {};
    const root = await navigator.storage.getDirectory();
    let dir: FileSystemDirectoryHandle;
    try {
      dir = await (await root.getDirectoryHandle(folder)).getDirectoryHandle('media');
    } catch {
      return files;
    }
    for await (const name of dir.keys()) {
      const file = await (await dir.getFileHandle(name)).getFile();
      const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
      const sha256 = [...new Uint8Array(digest)]
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
      files[name] = { size: file.size, sha256, modified: file.lastModified };
    }
    return files;
  }, FOLDER);
}

/** Overwrites a file in the media subfolder, as a damaged disk or a careless edit would. */
async function overwriteMedia(page: Page, name: string, bytes: number[]) {
  await page.evaluate(
    async ({ folder, name, bytes }) => {
      const root = await navigator.storage.getDirectory();
      const dir = await (await root.getDirectoryHandle(folder)).getDirectoryHandle('media');
      const writable = await (await dir.getFileHandle(name)).createWritable();
      await writable.write(new Uint8Array(bytes));
      await writable.close();
    },
    { folder: FOLDER, name, bytes },
  );
}

async function backUpNow(page: Page) {
  await page.getByTestId('backup-folder').getByRole('button', { name: 'Back up now' }).click();
}

/** Delete all data on the Settings page; the folder link stays. */
async function deleteEverything(page: Page) {
  await page.getByRole('button', { name: 'Delete all data…' }).click();
  const danger = page.getByRole('dialog', { name: 'Delete all data?' });
  await danger.getByLabel('Type DELETE to confirm').fill('DELETE');
  await danger.getByRole('button', { name: 'Delete everything' }).click();
  await expect(danger).toBeHidden();
  await expect(page.getByTestId('count-cards')).toHaveText('0');
}

/** Restores the newest bundle in the folder's backups subfolder through the Restore dialog. */
async function restoreFromFolderBackup(page: Page, path: string) {
  const files = await backupsOnDisk(page);
  const bundleName = Object.keys(files).find((name) => !name.endsWith('.manifest.json')) ?? '';
  writeFileSync(path, files[bundleName] ?? '');
  await page.goto('/settings');
  await page.getByTestId('restore-input').setInputFiles(path);
  const dialog = page.getByRole('dialog', { name: 'Restore from backup' });
  await dialog.getByRole('button', { name: 'Replace all data' }).click();
  await expect(dialog).toBeHidden();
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

  test('saves a pasted image beside the backup, writes it once, and restores it', async ({
    page,
  }, info) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'New deck' }).click();
    const deckDialog = page.getByRole('dialog', { name: 'New deck' });
    await deckDialog.getByLabel('Title').fill('Images');
    await deckDialog.getByRole('button', { name: 'Create deck' }).click();
    await page.getByRole('link', { name: 'Images', exact: true }).click();
    await page.getByRole('button', { name: 'Add card' }).click();
    const card = page.getByRole('dialog', { name: 'Add card' });
    await card.getByLabel('Question', { exact: true }).fill('What is this dot?');
    await card
      .locator('input[type="file"]')
      .first()
      .setInputFiles({ name: 'dot.png', mimeType: 'image/png', buffer: PNG });
    await expect(card.getByLabel('Question preview').locator('img[data-media-id]')).toBeVisible();
    await card.getByRole('button', { name: 'Save card' }).click();
    await expect(card).toBeHidden();

    await linkTheFolder(page);
    await backUpNow(page);
    await expect(page.getByText(`and 1 image to “${FOLDER}” as`)).toBeVisible();

    // The image is one file named by its checksum; the bundle stays text only and the manifest says so.
    const image = `${PNG_ID}.png`;
    const first = await mediaOnDisk(page);
    expect(Object.keys(first)).toEqual([image]);
    expect(first[image]).toMatchObject({ size: PNG.length, sha256: PNG_ID });
    const files = await backupsOnDisk(page);
    const manifest = JSON.parse(
      files[Object.keys(files).find((name) => name.endsWith('.manifest.json')) ?? ''] ?? '',
    ) as { media: unknown; bundle: { file: string } };
    expect(manifest.media).toEqual({ referenced: 1, inFolder: 1, missing: [] });
    expect(files[manifest.bundle.file]).not.toContain('dataBase64');

    // Nothing changed: no new set, and the image file is not written again.
    await backUpNow(page);
    await expect(page.getByText('Nothing has changed since your last backup')).toBeVisible();
    expect(Object.keys(await backupsOnDisk(page))).toHaveLength(2);
    expect(await mediaOnDisk(page)).toEqual(first);

    await page.goto('/settings');
    await deleteEverything(page);
    await restoreFromFolderBackup(page, info.outputPath('restore.json'));
    await expect(page.getByText(`Images from “${FOLDER}”: 1 loaded`)).toBeVisible();
    await expect(page.getByTestId('count-media')).toHaveText('1');
    await expect(page.getByTestId('media-missing')).toHaveCount(0);

    await page.goto('/decks');
    await page.getByRole('link', { name: 'Images', exact: true }).click();
    await page.getByRole('button', { name: /Edit card/ }).click();
    const restored = page
      .getByRole('dialog', { name: /Edit card/ })
      .getByLabel('Question preview')
      .locator('img[data-media-id]');
    await expect(restored).toHaveAttribute('src', /^blob:/);
    await expect.poll(() => restored.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(1);
  });

  test('lists images that were not saved, refuses a damaged file, and loads it once it is right', async ({
    page,
  }, info) => {
    // The synthetic bundle lists a second image without bytes: it can never be in a backup.
    const unsaved = fixtureBundle.media.filter((m) => !m.dataBase64).map((m) => m.id);
    expect(unsaved).toHaveLength(1);
    await importBundleThroughUi(page);
    await linkTheFolder(page);
    await backUpNow(page);
    await expect(page.getByText('Images not saved: 1.')).toBeVisible();
    await expect(page.getByText(`and 1 image to “${FOLDER}” as`)).toBeVisible();

    const image = `${PNG_ID}.png`;
    expect(Object.keys(await mediaOnDisk(page))).toEqual([image]);
    const files = await backupsOnDisk(page);
    const manifest = JSON.parse(
      files[Object.keys(files).find((name) => name.endsWith('.manifest.json')) ?? ''] ?? '',
    ) as { media: unknown };
    expect(manifest.media).toEqual({ referenced: 2, inFolder: 1, missing: unsaved });

    // The same size as the real image, but not its bytes: the name no longer matches the contents.
    await overwriteMedia(page, image, new Array<number>(PNG.length).fill(7));
    await page.goto('/settings');
    await deleteEverything(page);
    await restoreFromFolderBackup(page, info.outputPath('restore.json'));
    await expect(
      page.getByText(
        `Images from “${FOLDER}”: 0 loaded, 1 not found there, 1 skipped (the file does not match its name)`,
      ),
    ).toBeVisible();

    // Both images are listed as missing, by id, not silently.
    const missing = page.getByTestId('media-missing');
    await missing.getByText('2 images referenced by your cards have no stored bytes yet.').click();
    await expect(missing).toContainText(PNG_ID);
    await expect(missing).toContainText(unsaved[0] ?? '');

    // Put the real image back: loading from the backup folder brings it in, and the other stays listed.
    await overwriteMedia(page, image, [...PNG]);
    await page.getByRole('button', { name: 'Load images from backup folder' }).click();
    await expect(
      page.getByText(`Images from “${FOLDER}”: 1 loaded, 1 not found there`),
    ).toBeVisible();
    await expect(
      page.getByText('1 image referenced by your cards has no stored bytes yet.'),
    ).toBeVisible();
    await expect(page.getByTestId('count-media')).toHaveText('2');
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
