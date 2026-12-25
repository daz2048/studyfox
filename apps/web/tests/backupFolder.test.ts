import { afterEach, describe, expect, it } from 'vitest';
import { mediaFileName, parseBackupManifest } from '@julia-studyfox/core';
import { setSetting } from '../src/db/index.ts';
import { deleteAllData } from '../src/db/repositories/counts.ts';
import { SETTING_KEYS } from '../src/db/repositories/settings.ts';
import { backupErrorMessage, createBackup } from '../src/features/importExport/backup.ts';
import {
  BackupFolderError,
  BACKUP_SUBFOLDER,
  folderMedia,
  folderSink,
  folderState,
  linkFolder,
  MEDIA_SUBFOLDER,
  resolveFolderSink,
  settingsHandleStore,
  unlinkFolder,
  type HandleStore,
} from '../src/features/importExport/backupFolder.ts';
import { importBundle, validateBundle } from '../src/features/importExport/importBundle.ts';
import {
  describeImageLoad,
  loadImagesFromLinkedFolder,
} from '../src/features/importExport/restoreImages.ts';
import { readBlob } from '../src/lib/binary.ts';
import type { FolderHandle, FolderPermission } from '../src/lib/fileAccess.ts';
import { freshDb, makeBundle, NOW, pngMedia } from './helpers.ts';

const failure = (name: string) => new DOMException('simulated', name);

/** A directory in memory with the parts of the File System Access API the app uses. */
class FakeDirectory {
  readonly kind = 'directory' as const;
  readonly dirs = new Map<string, FakeDirectory>();
  readonly files = new Map<string, string>();
  /** Files written as binary (images), by name. */
  readonly blobs = new Map<string, Uint8Array<ArrayBuffer>>();
  permission: FolderPermission = 'granted';
  /** What the browser answers when it is asked for permission again. */
  answer: FolderPermission = 'granted';
  asked = 0;
  /** Makes the next operations fail with this DOMException name. */
  breakWith: string | null = null;

  constructor(readonly name: string) {}

  async getDirectoryHandle(name: string, opts?: { create?: boolean }) {
    if (this.breakWith) throw failure(this.breakWith);
    let dir = this.dirs.get(name);
    if (!dir) {
      if (!opts?.create) throw failure('NotFoundError');
      dir = new FakeDirectory(name);
      this.dirs.set(name, dir);
    }
    return dir;
  }

  async getFileHandle(name: string, opts?: { create?: boolean }) {
    if (!this.files.has(name) && !this.blobs.has(name)) {
      if (!opts?.create) throw failure('NotFoundError');
      this.files.set(name, '');
    }
    return {
      kind: 'file' as const,
      name,
      createWritable: async () => {
        let text = '';
        let bytes: Uint8Array<ArrayBuffer> | null = null;
        return {
          write: async (chunk: string | Blob) => {
            if (typeof chunk === 'string') text += chunk;
            else bytes = new Uint8Array(await readBlob(chunk));
          },
          close: async () => {
            if (bytes) {
              this.files.delete(name);
              this.blobs.set(name, bytes);
            } else {
              this.blobs.delete(name);
              this.files.set(name, text);
            }
          },
          abort: async () => {},
        };
      },
      getFile: async () => {
        const bytes = this.blobs.get(name);
        if (bytes) return new File([bytes], name);
        const text = this.files.get(name) ?? '';
        return { size: text.length, text: async () => text };
      },
    };
  }

  async removeEntry(name: string) {
    if (!this.files.delete(name) && !this.blobs.delete(name) && !this.dirs.delete(name)) {
      throw failure('NotFoundError');
    }
  }

  async *keys() {
    yield* this.files.keys();
    yield* this.blobs.keys();
    yield* this.dirs.keys();
  }

  async queryPermission() {
    return this.permission;
  }

  async requestPermission() {
    this.asked += 1;
    this.permission = this.answer;
    return this.permission;
  }
}

const asHandle = (dir: FakeDirectory) => dir as unknown as FolderHandle;

const memoryStore = (): HandleStore & { held: FolderHandle | null } => {
  const store = {
    held: null as FolderHandle | null,
    get: async () => store.held,
    set: async (handle: FolderHandle) => {
      store.held = handle;
    },
    clear: async () => {
      store.held = null;
    },
  };
  return store;
};

/** The picker, which only Chromium has; the app reads it from `window` when it is called. */
const picker = window as unknown as { showDirectoryPicker?: () => Promise<unknown> };
const pickerReturns = (result: () => Promise<unknown>) => {
  picker.showDirectoryPicker = result;
};

afterEach(() => {
  delete picker.showDirectoryPicker;
});

describe('folderSink', () => {
  it('keeps sets in the backups subfolder and reads them back', async () => {
    const root = new FakeDirectory('data');
    const sink = folderSink(asHandle(root));
    expect(await sink.list()).toEqual([]);
    expect(root.dirs.size).toBe(0);

    await sink.write('set.json', '{"a":1}');
    expect([...root.files.keys()]).toEqual([]);
    expect(root.dirs.get(BACKUP_SUBFOLDER)?.files.get('set.json')).toBe('{"a":1}');
    expect(await sink.read('set.json')).toBe('{"a":1}');
    expect(await sink.exists('set.json')).toBe(true);
    expect(await sink.list()).toEqual(['set.json']);

    await sink.remove('set.json');
    expect(await sink.exists('set.json')).toBe(false);
    expect(await sink.read('set.json')).toBeNull();
  });

  it('says what went wrong when permission or the folder itself is gone', async () => {
    const root = new FakeDirectory('data');
    const sink = folderSink(asHandle(root));
    root.breakWith = 'NotAllowedError';
    await expect(sink.write('a.json', 'x')).rejects.toMatchObject({
      name: 'BackupFolderError',
      code: 'permission',
      folderName: 'data',
    });
    root.breakWith = 'NotFoundError';
    await expect(sink.write('a.json', 'x')).rejects.toMatchObject({ code: 'missing' });
    root.breakWith = 'QuotaExceededError';
    await expect(sink.write('a.json', 'x')).rejects.toMatchObject({ name: 'QuotaExceededError' });
  });

  it('writes verified backups through createBackup and skips unchanged data', async () => {
    const db = freshDb();
    await importBundle(db, await makeBundle());
    const root = new FakeDirectory('data');
    const sink = folderSink(asHandle(root));

    const first = await createBackup(db, { sink, now: NOW });
    expect(first.verified).toBe(true);
    const names = [...(root.dirs.get(BACKUP_SUBFOLDER)?.files.keys() ?? [])];
    expect(names).toHaveLength(2);
    const manifestName = names.find((n) => n.endsWith('.manifest.json')) ?? '';
    const manifest = parseBackupManifest(
      JSON.parse(root.dirs.get(BACKUP_SUBFOLDER)?.files.get(manifestName) ?? ''),
    );
    expect(manifest.ok && manifest.value.verified.readBack).toBe(true);

    expect((await createBackup(db, { sink, now: NOW + 1000 })).status).toBe('unchanged');
    expect(root.dirs.get(BACKUP_SUBFOLDER)?.files.size).toBe(2);
  });
});

describe('linking the folder', () => {
  it('remembers a writable folder and creates its backups subfolder', async () => {
    const root = new FakeDirectory('data');
    pickerReturns(async () => root);
    const store = memoryStore();
    const handle = await linkFolder(store);
    expect(handle?.name).toBe('data');
    expect(store.held).toBe(handle);
    expect(root.dirs.has(BACKUP_SUBFOLDER)).toBe(true);
  });

  it('leaves everything as it was when the user backs out or the folder is not writable', async () => {
    const store = memoryStore();
    pickerReturns(async () => {
      throw failure('AbortError');
    });
    expect(await linkFolder(store)).toBeNull();

    const locked = new FakeDirectory('Documents');
    locked.breakWith = 'NotAllowedError';
    pickerReturns(async () => locked);
    await expect(linkFolder(store)).rejects.toBeInstanceOf(BackupFolderError);
    expect(store.held).toBeNull();
  });

  it('unlinks without touching what was saved there', async () => {
    const root = new FakeDirectory('data');
    pickerReturns(async () => root);
    const store = memoryStore();
    await linkFolder(store);
    await folderSink(asHandle(root)).write('keep.json', 'x');
    await unlinkFolder(store);
    expect(store.held).toBeNull();
    expect(root.dirs.get(BACKUP_SUBFOLDER)?.files.has('keep.json')).toBe(true);
  });
});

describe('folder state and permission', () => {
  it('reports unsupported, unlinked, ready and needs-permission', async () => {
    const store = memoryStore();
    expect(await folderState(store)).toEqual({ status: 'unsupported' });

    pickerReturns(async () => null);
    expect(await folderState(store)).toEqual({ status: 'unlinked' });

    const root = new FakeDirectory('data');
    store.held = asHandle(root);
    expect(await folderState(store)).toMatchObject({ status: 'ready', name: 'data' });
    root.permission = 'prompt';
    expect(await folderState(store)).toMatchObject({ status: 'needs-permission', name: 'data' });
    root.permission = 'denied';
    expect(await folderState(store)).toMatchObject({ status: 'needs-permission' });
  });

  it('picks the folder for a backup, asks again when permission lapsed, and fails when refused', async () => {
    const store = memoryStore();
    expect(await resolveFolderSink(store)).toBeNull();

    pickerReturns(async () => null);
    expect(await resolveFolderSink(store)).toBeNull();

    const root = new FakeDirectory('data');
    store.held = asHandle(root);
    expect(await resolveFolderSink(store)).toMatchObject({ folderName: 'data' });
    expect(root.asked).toBe(0);

    root.permission = 'prompt';
    expect(await resolveFolderSink(store)).toMatchObject({ folderName: 'data' });
    expect(root.asked).toBe(1);

    root.permission = 'prompt';
    root.answer = 'denied';
    await expect(resolveFolderSink(store)).rejects.toMatchObject({ code: 'permission' });
  });

  it('describes folder problems in plain language', () => {
    expect(backupErrorMessage(new BackupFolderError('permission', 'data'))).toContain('“data”');
    expect(backupErrorMessage(new BackupFolderError('missing', 'data'))).toContain(
      'could not be found',
    );
  });
});

describe('the stored link', () => {
  it('ignores a value that is not a folder handle', async () => {
    const db = freshDb();
    const store = settingsHandleStore(db);
    expect(await store.get()).toBeNull();
    await setSetting(db, SETTING_KEYS.backupFolder, 'junk');
    expect(await store.get()).toBeNull();
    await store.clear();
    expect(await db.settings.get(SETTING_KEYS.backupFolder)).toBeUndefined();
  });

  it('survives Delete all data together with the install id, and nothing else in settings does', async () => {
    const db = freshDb();
    await setSetting(db, SETTING_KEYS.backupFolder, 'link');
    await setSetting(db, SETTING_KEYS.backupInstallId, 'install');
    await setSetting(db, SETTING_KEYS.lastBackupAt, NOW);
    await setSetting(db, SETTING_KEYS.newPerDay, 7);
    await importBundle(db, await makeBundle());

    await deleteAllData(db);
    expect((await db.settings.toArray()).map((r) => r.key).sort()).toEqual([
      SETTING_KEYS.backupFolder,
      SETTING_KEYS.backupInstallId,
    ]);
    expect(await db.cards.count()).toBe(0);
  });
});

describe('the media folder', () => {
  it('keeps images in the media subfolder next to backups, and looking never creates it', async () => {
    const root = new FakeDirectory('data');
    const media = folderMedia(asHandle(root));
    expect(await media.names()).toEqual([]);
    expect(await media.size('a.png')).toBeNull();
    expect(await media.read('a.png')).toBeNull();
    expect(root.dirs.size).toBe(0);

    await media.write('a.png', new Blob([new Uint8Array([1, 2, 3])]));
    expect(root.dirs.get(MEDIA_SUBFOLDER)?.blobs.get('a.png')).toEqual(new Uint8Array([1, 2, 3]));
    expect(root.dirs.has(BACKUP_SUBFOLDER)).toBe(false);
    expect(await media.names()).toEqual(['a.png']);
    expect(await media.size('a.png')).toBe(3);
    expect(new Uint8Array(await readBlob((await media.read('a.png')) as File))).toEqual(
      new Uint8Array([1, 2, 3]),
    );

    await media.remove('a.png');
    await media.remove('a.png');
    expect(await media.names()).toEqual([]);
  });

  it('says what went wrong when permission is gone', async () => {
    const root = new FakeDirectory('data');
    root.breakWith = 'NotAllowedError';
    await expect(
      folderMedia(asHandle(root)).write('a.png', new Blob([new Uint8Array([1])])),
    ).rejects.toMatchObject({ name: 'BackupFolderError', code: 'permission', folderName: 'data' });
  });

  it('puts a backup in backups/ and its images in media/, and a second backup writes no image', async () => {
    const db = freshDb();
    await importBundle(db, await makeBundle());
    const root = new FakeDirectory('data');
    const sink = folderSink(asHandle(root));
    const png = await pngMedia();
    const image = mediaFileName(png.id, png.mime);

    const first = await createBackup(db, { sink, now: NOW });
    expect(first.images).toEqual({ referenced: 1, inFolder: 1, written: 1, missing: 0 });
    expect([...(root.dirs.get(MEDIA_SUBFOLDER)?.blobs.keys() ?? [])]).toEqual([image]);
    expect(root.dirs.get(BACKUP_SUBFOLDER)?.blobs.size).toBe(0);

    root.dirs.get(MEDIA_SUBFOLDER)?.blobs.set(image, new Uint8Array(png.size));
    const second = await createBackup(db, { sink, now: NOW + 1000 });
    // Same size, so the file counts as there; hashes are checked when images are written and restored.
    expect(second).toMatchObject({ status: 'unchanged', images: { written: 0, inFolder: 1 } });
  });
});

describe('loading images from the linked folder', () => {
  /** A library backed up to a folder, then restored as text only: its image rows are listed without bytes. */
  async function restoredWithoutImages() {
    pickerReturns(async () => null);
    const db = freshDb();
    await importBundle(db, await makeBundle());
    const root = new FakeDirectory('data');
    await createBackup(db, { sink: folderSink(asHandle(root)), now: NOW });
    const png = await pngMedia();
    const backups = root.dirs.get(BACKUP_SUBFOLDER);
    const bundleName = [...(backups?.files.keys() ?? [])].find(
      (n) => !n.endsWith('.manifest.json'),
    );
    const prepared = validateBundle(JSON.parse(backups?.files.get(bundleName ?? '') ?? ''));
    if (!prepared.ok) throw new Error(prepared.errors.join());

    await deleteAllData(db);
    await importBundle(db, prepared.bundle, { mode: 'replace' });
    const store = memoryStore();
    store.held = asHandle(root);
    expect((await db.media.get(png.id))?.blob).toBeUndefined();
    return { db, root, store, id: png.id, file: mediaFileName(png.id, png.mime) };
  }

  it('brings the images back after a restore, once, and reports what it did', async () => {
    const { db, store, id } = await restoredWithoutImages();

    const loaded = await loadImagesFromLinkedFolder(db, { store });
    expect(loaded?.folder).toBe('data');
    expect(loaded?.result).toMatchObject({ loaded: 1, notFound: [], mismatched: [] });
    expect(loaded && describeImageLoad(loaded)).toBe('Images from “data”: 1 loaded');
    expect((await db.media.get(id))?.blob).toBeDefined();
    expect(await loadImagesFromLinkedFolder(db, { store })).toBeNull();
  });

  it('lists an image the folder does not have, and refuses a file that is not that image', async () => {
    const { db, root, store, id, file } = await restoredWithoutImages();
    const images = root.dirs.get(MEDIA_SUBFOLDER);

    images?.blobs.delete(file);
    const gone = await loadImagesFromLinkedFolder(db, { store });
    expect(gone?.result).toMatchObject({ loaded: 0, notFound: [id] });
    expect(gone && describeImageLoad(gone)).toBe('Images from “data”: 0 loaded, 1 not found there');

    images?.blobs.set(file, new Uint8Array([1, 2, 3]));
    const damaged = await loadImagesFromLinkedFolder(db, { store });
    expect(damaged?.result).toMatchObject({ loaded: 0, notFound: [], mismatched: [file] });
    expect((await db.media.get(id))?.blob).toBeUndefined();
  });

  it('reads a folder that needs permission only when asked, and fails when permission is refused', async () => {
    const { db, root, store } = await restoredWithoutImages();
    root.permission = 'prompt';
    expect(await loadImagesFromLinkedFolder(db, { store })).toBeNull();
    expect(root.asked).toBe(0);

    root.answer = 'denied';
    await expect(loadImagesFromLinkedFolder(db, { store, ask: true })).rejects.toMatchObject({
      code: 'permission',
    });

    root.answer = 'granted';
    const loaded = await loadImagesFromLinkedFolder(db, { store, ask: true });
    expect(loaded?.result.loaded).toBe(1);
    expect(root.asked).toBe(2);
  });
});
