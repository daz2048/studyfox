import type { BackupSink } from './backupSinks.ts';
import { directorySink } from './directorySink.ts';

/** Where safety copies live inside the browser's origin-private file system. */
export const SAFETY_DIRECTORY = 'safety-copies';

/** True where the origin-private file system can be written to from the page. */
export const opfsAvailable = (): boolean =>
  typeof navigator !== 'undefined' &&
  typeof navigator.storage?.getDirectory === 'function' &&
  typeof FileSystemFileHandle !== 'undefined' &&
  'createWritable' in FileSystemFileHandle.prototype;

/**
 * A directory in the origin-private file system. The browser deletes it with "Clear site data", so it
 * is a second chance, not a backup.
 */
export function opfsSink(directory: string = SAFETY_DIRECTORY): BackupSink {
  return directorySink(async (create) =>
    (await navigator.storage.getDirectory()).getDirectoryHandle(directory, { create }),
  );
}
