export type SaveKind = 'saved' | 'downloaded' | 'cancelled';

export interface SaveOptions {
  /** `false` skips the save dialog and downloads straight away. */
  dialog?: boolean;
  /** Called after a save through the dialog with a way to read the saved file back. */
  onSaved?: (readBack: () => Promise<File>) => void;
}

interface WritableLike {
  write(data: Blob): Promise<void>;
  close(): Promise<void>;
}
interface FileHandleLike {
  kind: 'file';
  name: string;
  createWritable(): Promise<WritableLike>;
  getFile(): Promise<File>;
}
export interface DirectoryHandleLike {
  kind: 'directory';
  name: string;
  values(): AsyncIterable<FileHandleLike | DirectoryHandleLike>;
}

interface FsaWindow {
  showSaveFilePicker?: (options: unknown) => Promise<FileHandleLike>;
  showDirectoryPicker?: (options?: unknown) => Promise<DirectoryHandleLike>;
}

const fsa = (): FsaWindow => window as unknown as FsaWindow;

export type FolderPermission = 'granted' | 'prompt' | 'denied';

/** A folder the user picked. The permission methods exist in Chromium only and are missing from lib.dom. */
export type FolderHandle = FileSystemDirectoryHandle & {
  queryPermission?(descriptor: { mode: 'readwrite' }): Promise<FolderPermission>;
  requestPermission?(descriptor: { mode: 'readwrite' }): Promise<FolderPermission>;
};

const isAbort = (e: unknown) => e instanceof DOMException && e.name === 'AbortError';

export const canPickDirectory = () => typeof fsa().showDirectoryPicker === 'function';

export function downloadBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** Saves through the File System Access API when possible, otherwise as a normal download. */
export async function saveTextFile(
  name: string,
  text: string,
  opts: SaveOptions = {},
): Promise<SaveKind> {
  return saveFile(
    name,
    new Blob([text], { type: 'application/json' }),
    { description: 'JSON backup', accept: { 'application/json': ['.json'] } },
    opts,
  );
}

/** Saves any file the same way: a save dialog where the browser has one, otherwise a download. */
export async function saveFile(
  name: string,
  blob: Blob,
  type: { description: string; accept: Record<string, string[]> },
  opts: SaveOptions = {},
): Promise<SaveKind> {
  const picker = opts.dialog === false ? undefined : fsa().showSaveFilePicker;
  if (picker) {
    try {
      const handle = await picker.call(window, { suggestedName: name, types: [type] });
      const writable = await handle.createWritable();
      await writable.write(blob);
      await writable.close();
      opts.onSaved?.(() => handle.getFile());
      return 'saved';
    } catch (e) {
      if (isAbort(e)) return 'cancelled';
      // Blocked or unsupported in this context: fall through to a regular download.
    }
  }
  downloadBlob(blob, name);
  return 'downloaded';
}

/** All files under a user-picked directory; `null` when the picker is unavailable or cancelled. */
export async function pickDirectoryFiles(): Promise<File[] | null> {
  const picker = fsa().showDirectoryPicker;
  if (!picker) return null;
  try {
    const root = await picker.call(window, { mode: 'read' });
    const files: File[] = [];
    const walk = async (dir: DirectoryHandleLike): Promise<void> => {
      for await (const entry of dir.values()) {
        if (entry.kind === 'file') files.push(await entry.getFile());
        else await walk(entry);
      }
    };
    await walk(root);
    return files;
  } catch (e) {
    if (isAbort(e)) return null;
    throw e;
  }
}

/** Asks for a folder to write into; `null` when the picker is unavailable or the user backs out. */
export async function pickWritableDirectory(): Promise<FolderHandle | null> {
  const picker = fsa().showDirectoryPicker;
  if (!picker) return null;
  try {
    // DirectoryHandleLike only describes the read side; the real result is a FileSystemDirectoryHandle.
    return (await picker.call(window, {
      id: 'studyfox-backups',
      mode: 'readwrite',
    })) as unknown as FolderHandle;
  } catch (e) {
    if (isAbort(e)) return null;
    throw e;
  }
}
