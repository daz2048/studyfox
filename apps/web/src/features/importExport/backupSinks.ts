import { saveTextFile, type SaveKind } from '../../lib/fileAccess.ts';

/**
 * The images of every set in a folder, named `<sha256>.<ext>`. An image is stored once and shared by all
 * sets that show it, so a backup writes only the files that are not there yet.
 */
export interface MediaStore {
  /** The names of the entries in the folder; one that does not exist yet has none. */
  names(): Promise<string[]>;
  /** The file's size in bytes, or `null` when it is not there. */
  size(name: string): Promise<number | null>;
  write(name: string, data: Blob): Promise<void>;
  /** The stored file, or `null` when it is not there. */
  read(name: string): Promise<File | null>;
  /** Deletes a file that turned out to be wrong; nothing happens when it is not there. */
  remove(name: string): Promise<void>;
}

/**
 * Where backup files go. `write` reports how the file reached the user (`cancelled` when they
 * backed out); `read` returns what is really stored, so a backup can be checked after writing, or
 * `null` when this sink cannot read back (a download).
 */
export interface BackupSink {
  /**
   * True when the sink keeps whole sets side by side (a folder): manifests are written, listed and
   * pruned there. A save dialog or a download hands over one file and keeps nothing.
   */
  readonly keepsSets: boolean;
  /** Where a set's images go as files, for a sink that has such a place (the linked folder). Others embed or skip them. */
  readonly media?: MediaStore;
  write(name: string, text: string): Promise<SaveKind>;
  read(name: string): Promise<string | null>;
  list(): Promise<string[]>;
  remove(name: string): Promise<void>;
  exists(name: string): Promise<boolean>;
}

/** The two manual sinks keep nothing they could list or delete: the saved file belongs to the user. */
const handOver = {
  keepsSets: false,
  list: async () => [],
  remove: async () => {},
  exists: async () => false,
} as const;

/** A save dialog (File System Access API); the saved file is read back through its handle. */
export function saveDialogSink(): BackupSink {
  const saved = new Map<string, () => Promise<File>>();
  return {
    ...handOver,
    // If the dialog is blocked, saveTextFile falls back to a download, which cannot be read back.
    write: (name, text) =>
      saveTextFile(name, text, { onSaved: (readBack) => saved.set(name, readBack) }),
    read: async (name) => {
      const readBack = saved.get(name);
      return readBack ? (await readBack()).text() : null;
    },
  };
}

/** A plain browser download: it lands wherever the browser puts it and cannot be checked. */
export function downloadSink(): BackupSink {
  return {
    ...handOver,
    write: (name, text) => saveTextFile(name, text, { dialog: false }),
    read: async () => null,
  };
}

const hasSaveDialog = () =>
  typeof (window as { showSaveFilePicker?: unknown }).showSaveFilePicker === 'function';

/** Today's manual backup: a save dialog where the browser has one, otherwise a download. */
export const manualBackupSink = (): BackupSink =>
  hasSaveDialog() ? saveDialogSink() : downloadSink();
