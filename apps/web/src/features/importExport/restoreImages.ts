import type { AppDb } from '../../db/dexie.ts';
import { countMissingMediaBlobs } from '../../db/repositories/media.ts';
import { currentLocale, i18n } from '../../i18n/index.ts';
import type { FolderHandle } from '../../lib/fileAccess.ts';
import {
  folderMedia,
  folderState,
  resolveFolder,
  settingsHandleStore,
  type HandleStore,
} from './backupFolder.ts';
import { importMissingMedia, type MediaLoadResult } from './mediaFolder.ts';

export interface LinkedImages {
  folder: string;
  result: MediaLoadResult;
}

/**
 * Loads the images the library lists but holds no bytes for from the `media` folder of the linked backup folder.
 * With `ask` (a user's click) permission is requested again if it lapsed and a refusal throws; without it the
 * folder is used only when it can be read right now. `null` when there is nothing to load or no folder to read.
 */
export async function loadImagesFromLinkedFolder(
  db: AppDb,
  opts: {
    ask?: boolean;
    store?: HandleStore;
    onProgress?: (done: number, total: number) => void;
  } = {},
): Promise<LinkedImages | null> {
  if ((await countMissingMediaBlobs(db)) === 0) return null;
  const store = opts.store ?? settingsHandleStore(db);
  let handle: FolderHandle | null;
  if (opts.ask) {
    handle = await resolveFolder(store);
  } else {
    const state = await folderState(store);
    handle = state.status === 'ready' ? state.handle : null;
  }
  if (!handle) return null;
  return {
    folder: handle.name,
    result: await importMissingMedia(db, folderMedia(handle), opts.onProgress),
  };
}

/** One sentence on what loading images from the folder did, with every kind of shortfall counted. */
export function describeImageLoad({ folder, result }: LinkedImages): string {
  const parts = [i18n.t('importExport:images.loaded', { count: result.loaded })];
  if (result.notFound.length > 0) {
    parts.push(i18n.t('importExport:images.notFound', { count: result.notFound.length }));
  }
  if (result.mismatched.length > 0) {
    parts.push(i18n.t('importExport:images.mismatched', { count: result.mismatched.length }));
  }
  const summary = new Intl.ListFormat(currentLocale(), { style: 'long', type: 'unit' }).format(
    parts,
  );
  return i18n.t('importExport:images.fromFolder', { folder, summary });
}

/** True when some image could not be loaded, so the message deserves more attention than a success. */
export const imageLoadFellShort = ({ result }: LinkedImages): boolean =>
  result.notFound.length + result.mismatched.length > 0;
