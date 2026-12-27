import type { AppDb } from '../../db/dexie.ts';
import { getSetting, setSetting, SETTING_KEYS } from '../../db/repositories/settings.ts';
import {
  canPickDirectory,
  pickWritableDirectory,
  type FolderHandle,
  type FolderPermission,
} from '../../lib/fileAccess.ts';
import type { BackupSink, MediaStore } from './backupSinks.ts';
import { directoryMedia, directorySink } from './directorySink.ts';

/** The subfolder of the linked folder that holds backup sets; with the project's `data/` linked it is `data/backups/`. */
export const BACKUP_SUBFOLDER = 'backups';

/** The subfolder that holds the images of every set, as `<sha256>.<ext>`; with `data/` linked it is `data/media/`. */
export const MEDIA_SUBFOLDER = 'media';

/** Fired on `window` when the link or its permission changes, so every open view re-reads the state. */
export const BACKUP_FOLDER_CHANGED = 'studyfox:backup-folder-changed';
export const notifyFolderChanged = (): void => {
  window.dispatchEvent(new Event(BACKUP_FOLDER_CHANGED));
};

/** The two things that stop a write to the linked folder and that the user can fix. */
export class BackupFolderError extends Error {
  constructor(
    readonly code: 'permission' | 'missing',
    readonly folderName: string,
    options?: ErrorOptions,
  ) {
    super(`backup folder ${code}: ${folderName}`, options);
    this.name = 'BackupFolderError';
  }
}

/** Turns the browser's file errors into a `BackupFolderError` where the user can act on them. */
function folderError(e: unknown, handle: FolderHandle): unknown {
  const name = e instanceof DOMException ? e.name : '';
  if (name === 'NotAllowedError')
    return new BackupFolderError('permission', handle.name, { cause: e });
  if (name === 'NotFoundError') return new BackupFolderError('missing', handle.name, { cause: e });
  return e;
}

/** Where the chosen folder is remembered. Tests swap it, since a fake handle cannot be stored in IndexedDB. */
export interface HandleStore {
  get(): Promise<FolderHandle | null>;
  set(handle: FolderHandle): Promise<void>;
  clear(): Promise<void>;
}

const isFolderHandle = (value: unknown): value is FolderHandle =>
  typeof value === 'object' &&
  value !== null &&
  (value as { kind?: unknown }).kind === 'directory' &&
  typeof (value as { getDirectoryHandle?: unknown }).getDirectoryHandle === 'function';

/** The handle lives in the `settings` table: Chromium stores file handles in IndexedDB. Never exported. */
export const settingsHandleStore = (db: AppDb): HandleStore => ({
  get: async () => {
    const stored = await getSetting<unknown>(db, SETTING_KEYS.backupFolder, null);
    return isFolderHandle(stored) ? stored : null;
  },
  set: (handle) =>
    db.transaction('rw', db.settings, async () => {
      await setSetting(db, SETTING_KEYS.backupFolder, handle);
      await db.settings.delete(SETTING_KEYS.backupLastCheckedAt);
    }),
  clear: () =>
    db.transaction('rw', db.settings, async () => {
      await db.settings.delete(SETTING_KEYS.backupFolder);
      await db.settings.delete(SETTING_KEYS.backupLastCheckedAt);
    }),
});

/** What the browser says about write access right now; a browser without the API has nothing to ask. */
export async function folderPermission(handle: FolderHandle): Promise<FolderPermission> {
  return (await handle.queryPermission?.({ mode: 'readwrite' })) ?? 'granted';
}

/** Asks for write access again. The browser only allows it from a click, so call it first in the handler. */
export async function requestFolderPermission(handle: FolderHandle): Promise<FolderPermission> {
  try {
    return (await handle.requestPermission?.({ mode: 'readwrite' })) ?? 'granted';
  } catch {
    return 'denied';
  }
}

export type FolderState =
  | { status: 'unsupported' }
  | { status: 'unlinked' }
  | { status: 'ready'; name: string; handle: FolderHandle }
  | { status: 'needs-permission'; name: string; handle: FolderHandle };

export async function folderState(store: HandleStore): Promise<FolderState> {
  if (!canPickDirectory()) return { status: 'unsupported' };
  const handle = await store.get();
  if (!handle) return { status: 'unlinked' };
  const permission = await folderPermission(handle).catch((): FolderPermission => 'denied');
  return {
    status: permission === 'granted' ? 'ready' : 'needs-permission',
    name: handle.name,
    handle,
  };
}

/**
 * Asks the user for a folder and remembers it; `null` when they back out. Creating the backups
 * subfolder here shows at once if the folder cannot be written, instead of at the first backup.
 */
export async function linkFolder(store: HandleStore): Promise<FolderHandle | null> {
  const handle = await pickWritableDirectory();
  if (!handle) return null;
  try {
    await handle.getDirectoryHandle(BACKUP_SUBFOLDER, { create: true });
  } catch (e) {
    throw folderError(e, handle);
  }
  await store.set(handle);
  return handle;
}

/** Forgets the folder. Backups already saved there stay where they are. */
export const unlinkFolder = (store: HandleStore): Promise<void> => store.clear();

/** Wraps file calls so the browser's errors become a `BackupFolderError` where the user can act on them. */
const guardedBy =
  (handle: FolderHandle) =>
  <A extends unknown[], R>(call: (...args: A) => Promise<R>) =>
  async (...args: A): Promise<R> => {
    try {
      return await call(...args);
    } catch (e) {
      throw folderError(e, handle);
    }
  };

/** The linked folder's `media/` subfolder, with the browser's file errors made readable. */
export function folderMedia(handle: FolderHandle): MediaStore {
  const images = directoryMedia((create) => handle.getDirectoryHandle(MEDIA_SUBFOLDER, { create }));
  const guarded = guardedBy(handle);
  return {
    names: guarded(images.names),
    size: guarded(images.size),
    write: guarded(images.write),
    read: guarded(images.read),
    remove: guarded(images.remove),
  };
}

/** The linked folder as a backup sink, with the browser's file errors made readable. */
export function folderSink(handle: FolderHandle): BackupSink {
  const sink = directorySink((create) => handle.getDirectoryHandle(BACKUP_SUBFOLDER, { create }));
  const guarded = guardedBy(handle);
  return {
    keepsSets: true,
    write: guarded(sink.write),
    read: guarded(sink.read),
    list: guarded(sink.list),
    remove: guarded(sink.remove),
    exists: guarded(sink.exists),
    media: folderMedia(handle),
  };
}

/**
 * The linked folder, with permission asked for again when it lapsed (which needs the click that started
 * the action), or `null` when there is no folder to use. Throws `BackupFolderError` when permission is refused.
 */
export async function resolveFolder(store: HandleStore): Promise<FolderHandle | null> {
  if (!canPickDirectory()) return null;
  const handle = await store.get();
  if (!handle) return null;
  let permission = await folderPermission(handle).catch((): FolderPermission => 'denied');
  if (permission !== 'granted') permission = await requestFolderPermission(handle);
  if (permission !== 'granted') throw new BackupFolderError('permission', handle.name);
  return handle;
}

/**
 * The sink for a backup the user asked for: the linked folder (asking for permission again when it
 * lapsed, which needs the click that started the backup), or `null` for the save dialog or a download.
 * Throws `BackupFolderError` when the folder is linked but permission is refused.
 */
export async function resolveFolderSink(
  store: HandleStore,
): Promise<{ sink: BackupSink; folderName: string } | null> {
  const handle = await resolveFolder(store);
  return handle ? { sink: folderSink(handle), folderName: handle.name } : null;
}
