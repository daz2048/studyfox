import type { BackupSink } from './backupSinks.ts';

/** Where safety copies live inside the browser's origin-private file system. */
export const SAFETY_DIRECTORY = 'safety-copies';

/** True where the origin-private file system can be written to from the page. */
export const opfsAvailable = (): boolean =>
  typeof navigator !== 'undefined' &&
  typeof navigator.storage?.getDirectory === 'function' &&
  typeof FileSystemFileHandle !== 'undefined' &&
  'createWritable' in FileSystemFileHandle.prototype;

const notFound = (e: unknown) => e instanceof DOMException && e.name === 'NotFoundError';

/**
 * A directory in the origin-private file system: it keeps whole sets side by side and can read them
 * back. The browser deletes it with "Clear site data", so it is a second chance, not a backup.
 */
export function opfsSink(directory: string = SAFETY_DIRECTORY): BackupSink {
  const open = async (create: boolean) =>
    (await navigator.storage.getDirectory()).getDirectoryHandle(directory, { create });
  return {
    keepsSets: true,
    write: async (name, text) => {
      const file = await (await open(true)).getFileHandle(name, { create: true });
      const writable = await file.createWritable();
      try {
        await writable.write(text);
      } catch (e) {
        await writable.abort().catch(() => {});
        throw e;
      }
      await writable.close();
      return 'saved';
    },
    read: async (name) => {
      try {
        return await (
          await (await open(false)).getFileHandle(name)
        )
          .getFile()
          .then((f) => f.text());
      } catch (e) {
        if (notFound(e)) return null;
        throw e;
      }
    },
    list: async () => {
      try {
        const names: string[] = [];
        for await (const name of (await open(false)).keys()) names.push(name);
        return names;
      } catch (e) {
        if (notFound(e)) return [];
        throw e;
      }
    },
    remove: async (name) => {
      try {
        await (await open(false)).removeEntry(name);
      } catch (e) {
        if (!notFound(e)) throw e;
      }
    },
    exists: async (name) => {
      try {
        await (await open(false)).getFileHandle(name);
        return true;
      } catch (e) {
        if (notFound(e)) return false;
        throw e;
      }
    },
  };
}
