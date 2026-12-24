import { afterEach, describe, expect, it } from 'vitest';
import { parseBackupManifest } from '@julia-studyfox/core';
import { setSetting } from '../src/db/index.ts';
import { deleteAllData } from '../src/db/repositories/counts.ts';
import { SETTING_KEYS } from '../src/db/repositories/settings.ts';
import { backupErrorMessage, createBackup } from '../src/features/importExport/backup.ts';
import {
  BackupFolderError,
  BACKUP_SUBFOLDER,
  folderSink,
  folderState,
  linkFolder,
  resolveFolderSink,
  settingsHandleStore,
  unlinkFolder,
  type HandleStore,
} from '../src/features/importExport/backupFolder.ts';
import { importBundle } from '../src/features/importExport/importBundle.ts';
import type { FolderHandle, FolderPermission } from '../src/lib/fileAccess.ts';
import { freshDb, makeBundle, NOW } from './helpers.ts';

const failure = (name: string) => new DOMException('simulated', name);

/** A directory in memory with the parts of the File System Access API the app uses. */
class FakeDirectory {
  readonly kind = 'directory' as const;
  readonly dirs = new Map<string, FakeDirectory>();
  readonly files = new Map<string, string>();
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
    if (!this.files.has(name)) {
      if (!opts?.create) throw failure('NotFoundError');
      this.files.set(name, '');
    }
    return {
      kind: 'file' as const,
      name,
      createWritable: async () => {
        let text = '';
        return {
          write: async (chunk: string) => {
            text += chunk;
          },
          close: async () => {
            this.files.set(name, text);
          },
          abort: async () => {},
        };
      },
      getFile: async () => ({ text: async () => this.files.get(name) ?? '' }),
    };
  }

  async removeEntry(name: string) {
    if (!this.files.delete(name) && !this.dirs.delete(name)) throw failure('NotFoundError');
  }

  async *keys() {
    yield* this.files.keys();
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
