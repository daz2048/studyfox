import type { BackupSink, MediaStore } from '../src/features/importExport/backupSinks.ts';
import { readBlob } from '../src/lib/binary.ts';

export const isManifest = (name: string) => name.endsWith('.manifest.json');

/** An image folder in memory that logs what is written; tests replace its methods to inject failures. */
export function memoryMedia(log: string[] = []) {
  const files = new Map<string, Uint8Array<ArrayBuffer>>();
  const store: MediaStore = {
    names: async () => [...files.keys()],
    size: async (name) => files.get(name)?.byteLength ?? null,
    write: async (name, data) => {
      log.push(`image ${name}`);
      files.set(name, new Uint8Array(await readBlob(data)));
    },
    read: async (name) => {
      const bytes = files.get(name);
      return bytes ? new File([bytes], name) : null;
    },
    remove: async (name) => {
      files.delete(name);
    },
  };
  return { store, files, log };
}

/** A folder-like sink in memory; give it a media store to make it keep images as files. */
export function memorySink(media?: MediaStore, log: string[] = []) {
  const files = new Map<string, string>();
  const sink: BackupSink = {
    keepsSets: true,
    write: async (name, text) => {
      log.push(isManifest(name) ? `manifest ${name}` : `bundle ${name}`);
      files.set(name, text);
      return 'saved';
    },
    read: async (name) => files.get(name) ?? null,
    list: async () => [...files.keys()],
    remove: async (name) => {
      files.delete(name);
    },
    exists: async (name) => files.has(name),
    ...(media ? { media } : {}),
  };
  return { sink, files, log };
}
