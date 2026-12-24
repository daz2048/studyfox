import type { BackupSink } from './backupSinks.ts';

const isNotFound = (e: unknown) => e instanceof DOMException && e.name === 'NotFoundError';

/**
 * A directory used as a backup sink: it keeps whole sets side by side and can read them back. `open`
 * returns the directory; reads and listings pass `create: false`, so looking never creates it.
 */
export function directorySink(
  open: (create: boolean) => Promise<FileSystemDirectoryHandle>,
): BackupSink {
  const quietly = async <T>(missing: T, action: (dir: FileSystemDirectoryHandle) => Promise<T>) => {
    try {
      return await action(await open(false));
    } catch (e) {
      if (isNotFound(e)) return missing;
      throw e;
    }
  };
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
    read: (name) =>
      quietly<string | null>(null, async (dir) =>
        (await (await dir.getFileHandle(name)).getFile()).text(),
      ),
    list: () =>
      quietly<string[]>([], async (dir) => {
        const names: string[] = [];
        for await (const name of dir.keys()) names.push(name);
        return names;
      }),
    remove: (name) => quietly<void>(undefined, (dir) => dir.removeEntry(name)),
    exists: (name) =>
      quietly(false, async (dir) => {
        await dir.getFileHandle(name);
        return true;
      }),
  };
}
