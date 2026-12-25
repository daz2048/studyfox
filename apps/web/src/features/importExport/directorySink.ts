import type { BackupSink, MediaStore } from './backupSinks.ts';

const isNotFound = (e: unknown) => e instanceof DOMException && e.name === 'NotFoundError';

type OpenDirectory = (create: boolean) => Promise<FileSystemDirectoryHandle>;

/** Runs `action` on the directory without creating it; a directory or entry that does not exist gives `missing`. */
function lookup(open: OpenDirectory) {
  return async <T>(missing: T, action: (dir: FileSystemDirectoryHandle) => Promise<T>) => {
    try {
      return await action(await open(false));
    } catch (e) {
      if (isNotFound(e)) return missing;
      throw e;
    }
  };
}

/** Writes through a swap file the browser replaces on `close()`, so a half-written file is never visible. */
async function writeFile(dir: FileSystemDirectoryHandle, name: string, data: string | Blob) {
  const file = await dir.getFileHandle(name, { create: true });
  const writable = await file.createWritable();
  try {
    await writable.write(data);
  } catch (e) {
    await writable.abort().catch(() => {});
    throw e;
  }
  await writable.close();
}

async function entryNames(dir: FileSystemDirectoryHandle): Promise<string[]> {
  const names: string[] = [];
  for await (const name of dir.keys()) names.push(name);
  return names;
}

/**
 * A directory used as a backup sink: it keeps whole sets side by side and can read them back. `open`
 * returns the directory; reads and listings pass `create: false`, so looking never creates it.
 */
export function directorySink(open: OpenDirectory): BackupSink {
  const quietly = lookup(open);
  return {
    keepsSets: true,
    write: async (name, text) => {
      await writeFile(await open(true), name, text);
      return 'saved';
    },
    read: (name) =>
      quietly<string | null>(null, async (dir) =>
        (await (await dir.getFileHandle(name)).getFile()).text(),
      ),
    list: () => quietly<string[]>([], entryNames),
    remove: (name) => quietly<void>(undefined, (dir) => dir.removeEntry(name)),
    exists: (name) =>
      quietly(false, async (dir) => {
        await dir.getFileHandle(name);
        return true;
      }),
  };
}

/** A directory used as the image folder of a backup: the same rules as `directorySink`, for binary files. */
export function directoryMedia(open: OpenDirectory): MediaStore {
  const quietly = lookup(open);
  return {
    names: () => quietly<string[]>([], entryNames),
    size: (name) =>
      quietly<number | null>(
        null,
        async (dir) => (await (await dir.getFileHandle(name)).getFile()).size,
      ),
    write: async (name, data) => writeFile(await open(true), name, data),
    read: (name) =>
      quietly<File | null>(null, async (dir) => (await dir.getFileHandle(name)).getFile()),
    remove: (name) => quietly<void>(undefined, (dir) => dir.removeEntry(name)),
  };
}
