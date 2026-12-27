import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { type Page } from '@playwright/test';
import { expect } from './test.ts';

export const FOLDER = 'e2e-backup-folder';
// The same 1x1 PNG the unit tests use; a card with it is the "pasted image".
export const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==',
  'base64',
);
export const PNG_ID = createHash('sha256').update(PNG).digest('hex');

/**
 * Headless Chromium cannot drive the real folder picker, so a folder in the origin-private file system stands in
 * for it: `showDirectoryPicker` returns that directory, and a localStorage key lets a test make the browser
 * forget write permission, as it does between visits. Nothing on the real disk is touched.
 */
export async function standInForAFolder(page: Page) {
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
export async function backupsOnDisk(page: Page): Promise<Record<string, string>> {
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
export async function mediaOnDisk(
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
export async function overwriteMedia(page: Page, name: string, bytes: number[]) {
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

export async function backUpNow(page: Page) {
  await page.getByTestId('backup-folder').getByRole('button', { name: 'Back up now' }).click();
}

/** Delete all data on the Settings page; the folder link stays. */
export async function deleteEverything(page: Page) {
  await page.getByRole('button', { name: 'Delete all data…' }).click();
  const danger = page.getByRole('dialog', { name: 'Delete all data?' });
  await danger.getByLabel('Type DELETE to confirm').fill('DELETE');
  await danger.getByRole('button', { name: 'Delete everything' }).click();
  await expect(danger).toBeHidden();
  await expect(page.getByTestId('count-cards')).toHaveText('0');
}

/** Restores the newest bundle in the folder's backups subfolder through the Restore dialog. */
export async function restoreFromFolderBackup(page: Page, path: string) {
  const files = await backupsOnDisk(page);
  const bundleName = Object.keys(files).find((name) => !name.endsWith('.manifest.json')) ?? '';
  writeFileSync(path, files[bundleName] ?? '');
  await page.goto('/settings');
  await page.getByTestId('restore-input').setInputFiles(path);
  const dialog = page.getByRole('dialog', { name: 'Restore from backup' });
  await dialog.getByRole('button', { name: 'Replace all data' }).click();
  await expect(dialog).toBeHidden();
}

export async function linkTheFolder(page: Page) {
  await page.goto('/settings');
  const card = page.getByTestId('backup-folder');
  await expect(card.getByTestId('backup-folder-status')).toHaveText('No backup folder chosen.');
  await card.getByRole('button', { name: 'Choose backup folder…' }).click();
  await expect(card.getByTestId('backup-folder-status')).toContainText(`“${FOLDER}”`);
}

/** One backup set in the linked folder, read from its manifest. */
export interface SetOnDisk {
  name: string;
  reason: string;
  createdAt: number;
  counts: { cards: number; reviewLogs: number };
  bundle: { file: string };
}

/** The sets in the linked folder's backups subfolder, oldest first. */
export async function setsOnDisk(page: Page): Promise<SetOnDisk[]> {
  const files = await backupsOnDisk(page).catch(() => ({}) as Record<string, string>);
  return Object.entries(files)
    .filter(([name]) => name.endsWith('.manifest.json'))
    .map(([name, text]) => ({ name, ...(JSON.parse(text) as Omit<SetOnDisk, 'name'>) }))
    .sort((a, b) => a.createdAt - b.createdAt);
}

/** A row of the app's `settings` table, read straight from IndexedDB; `null` when it is not there. */
export async function storedSetting(page: Page, key: string): Promise<unknown> {
  return page.evaluate(
    (rowKey) =>
      new Promise<unknown>((resolve, reject) => {
        const open = indexedDB.open('daz-gizmo');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const get = db.transaction('settings', 'readonly').objectStore('settings').get(rowKey);
          get.onerror = () => reject(get.error);
          get.onsuccess = () => {
            db.close();
            resolve((get.result as { value?: unknown } | undefined)?.value ?? null);
          };
        };
      }),
    key,
  );
}
