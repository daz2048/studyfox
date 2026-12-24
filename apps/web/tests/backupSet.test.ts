import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BACKUP_ERROR_CODES,
  BackupError,
  BUNDLE_VERSION,
  parseBackupManifest,
} from '@julia-studyfox/core';
import { createDeck, getSetting, SETTING_KEYS } from '../src/db/index.ts';
import type { AppDb } from '../src/db/dexie.ts';
import {
  backupErrorMessage,
  buildBackupBundle,
  buildBackupSet,
  createBackup,
  MAX_BUNDLE_BYTES,
} from '../src/features/importExport/backup.ts';
import type { BackupSink } from '../src/features/importExport/backupSinks.ts';
import { importBundle, readBundleFile } from '../src/features/importExport/importBundle.ts';
import { sniffImportFile } from '../src/features/importExport/sniffImportFile.ts';
import { sha256Hex } from '../src/lib/binary.ts';
import { freshDb, makeBundle, NOW, pngMedia, qaCard } from './helpers.ts';

const HOUR = 3_600_000;
const META = { reason: 'manual', installId: 'install-1', appVersion: '0.0.0' } as const;
const isManifest = (name: string) => name.endsWith('.manifest.json');

/** A folder-like sink kept in memory; tests replace its methods to inject failures. */
function memorySink() {
  const files = new Map<string, string>();
  const sink: BackupSink = {
    keepsSets: true,
    write: async (name, text) => {
      files.set(name, text);
      return 'saved';
    },
    read: async (name) => files.get(name) ?? null,
    list: async () => [...files.keys()],
    remove: async (name) => {
      files.delete(name);
    },
    exists: async (name) => files.has(name),
  };
  return { sink, files };
}

async function seededDb(): Promise<AppDb> {
  const db = freshDb();
  await importBundle(db, await makeBundle());
  return db;
}

const setting = (db: AppDb, key: string) => getSetting<unknown>(db, key, null);

describe('buildBackupSet', () => {
  it('checksums the exact text, counts the bundle, and hashes content without exportedAt', async () => {
    const db = await seededDb();
    const set = await buildBackupSet(await buildBackupBundle(db, { now: NOW }), {
      ...META,
      now: NOW,
    });
    const later = await buildBackupSet(await buildBackupBundle(db, { now: NOW + HOUR }), {
      ...META,
      now: NOW + HOUR,
    });

    expect(set.sha256).toBe(await sha256Hex(set.text));
    expect(later.sha256).not.toBe(set.sha256);
    expect(later.contentHash).toBe(set.contentHash);
    expect(set.manifestName).toBe(set.fileName.replace(/\.json$/, '.manifest.json'));
    expect(set.manifest).toMatchObject({
      createdAt: NOW,
      bundle: {
        file: set.fileName,
        bytes: set.bytes,
        sha256: set.sha256,
        bundleVersion: BUNDLE_VERSION,
      },
      counts: { decks: 2, cards: 8 },
    });
    const verified = { at: NOW, readBack: true, parsed: true, integrity: true } as const;
    expect(parseBackupManifest({ ...set.manifest, verified }).ok).toBe(true);

    await createDeck(db, { title: 'New' });
    const changed = await buildBackupSet(await buildBackupBundle(db, { now: NOW }), {
      ...META,
      now: NOW,
    });
    expect(changed.contentHash).not.toBe(set.contentHash);
  });

  it('refuses a database that would not restore, as an invalid backup', async () => {
    const db = await seededDb();
    await db.cards.add({ ...qaCard('orphan', 'no-such-deck', 'Q'), contentHash: 'x' });
    const error = await buildBackupSet(await buildBackupBundle(db, { now: NOW }), {
      ...META,
      now: NOW,
    }).catch((e: unknown) => e);
    expect(error).toMatchObject({ code: 'invalid' });
  });

  it('drops the query string and fragment from image source addresses', async () => {
    const db = await seededDb();
    const { id } = await pngMedia();
    await db.media.update(id, { sourceUrl: 'https://cdn.example.com/a.png?sig=1&exp=2#top' });
    const bundle = await buildBackupBundle(db, { now: NOW });
    expect(bundle.media.find((m) => m.id === id)?.sourceUrl).toBe('https://cdn.example.com/a.png');
  });
});

describe('createBackup to a sink that keeps sets', () => {
  it('writes the bundle, reads it back, then writes the manifest and records the evidence', async () => {
    const db = await seededDb();
    const { sink, files } = memorySink();
    const order: string[] = [];
    const write = sink.write;
    sink.write = (name, text) => (order.push(name), write(name, text));

    const result = await createBackup(db, { sink, now: NOW, reason: 'auto' });

    expect(result).toMatchObject({ status: 'saved', verified: true, counts: { cards: 8 } });
    expect(order).toEqual([result.fileName, result.fileName.replace(/\.json$/, '.manifest.json')]);
    const manifest = parseBackupManifest(JSON.parse(files.get(order[1] ?? '') ?? ''));
    if (!manifest.ok) throw new Error(manifest.errors.join());
    expect(manifest.value).toMatchObject({ reason: 'auto', verified: { at: NOW, readBack: true } });
    expect(manifest.value.bundle.sha256).toBe(await sha256Hex(files.get(result.fileName) ?? ''));
    expect(await setting(db, SETTING_KEYS.lastBackupAt)).toBe(NOW);
    expect(await setting(db, SETTING_KEYS.backupLastVerifiedAt)).toBe(NOW);
    expect(await setting(db, SETTING_KEYS.backupLastContentHash)).toBe(manifest.value.contentHash);
    expect(await setting(db, SETTING_KEYS.backupInstallId)).toBe(manifest.value.installId);
    // Health keys are install-local: they never travel in a backup.
    expect(files.get(result.fileName)).not.toContain('backup.');
  });

  it('writes no second file while the database is unchanged', async () => {
    const db = await seededDb();
    const { sink, files } = memorySink();
    await createBackup(db, { sink, now: NOW });

    const again = await createBackup(db, { sink, now: NOW + HOUR });
    expect(again.status).toBe('unchanged');
    expect(files.size).toBe(2);
    expect(await setting(db, SETTING_KEYS.backupLastCheckedAt)).toBe(NOW + HOUR);
    expect(await setting(db, SETTING_KEYS.backupLastVerifiedAt)).toBe(NOW);

    // A change is written, and a second set in the same minute gets its own name.
    await createDeck(db, { title: 'New' });
    const changed = await createBackup(db, { sink, now: NOW + 1000 });
    expect(changed.fileName).toMatch(/-2\.json$/);
    expect(files.size).toBe(4);
  });

  it('restores verified evidence when an existing unchanged set is found', async () => {
    const db = await seededDb();
    const { sink } = memorySink();
    await createBackup(db, { sink, now: NOW });
    await db.settings.clear();

    const again = await createBackup(db, { sink, now: NOW + HOUR });

    expect(again.status).toBe('unchanged');
    expect(await setting(db, SETTING_KEYS.backupLastCheckedAt)).toBe(NOW + HOUR);
    expect(await setting(db, SETTING_KEYS.backupLastVerifiedAt)).toBe(NOW);
    expect(await setting(db, SETTING_KEYS.lastBackupAt)).toBe(NOW);
    expect(await setting(db, SETTING_KEYS.backupLastContentHash)).toMatch(/^[a-f0-9]{64}$/);
  });

  it('writes a fresh set beside a damaged one instead of calling the data unchanged', async () => {
    const db = await seededDb();
    const { sink, files } = memorySink();
    const first = await createBackup(db, { sink, now: NOW });
    const damaged = `${files.get(first.fileName) ?? ''} `;
    files.set(first.fileName, damaged);

    const again = await createBackup(db, { sink, now: NOW + HOUR });

    expect(again).toMatchObject({ status: 'saved', verified: true });
    expect(again.fileName).not.toBe(first.fileName);
    expect(files.get(first.fileName)).toBe(damaged);
    expect(files.size).toBe(4);
    expect(await setting(db, SETTING_KEYS.backupLastVerifiedAt)).toBe(NOW + HOUR);
  });

  it('runs backups to the same sink one at a time', async () => {
    const db = await seededDb();
    const { sink, files } = memorySink();

    const results = await Promise.all([
      createBackup(db, { sink, now: NOW }),
      createBackup(db, { sink, now: NOW }),
    ]);

    expect(results.map((r) => r.status).sort()).toEqual(['saved', 'unchanged']);
    expect(files.size).toBe(2);
  });

  type Inject = (db: AppDb, sink: BackupSink, files: Map<string, string>) => unknown;
  const inject: Record<string, Inject> = {
    build: (db) => db.cards.add({ ...qaCard('orphan', 'no-such-deck', 'Q'), contentHash: 'x' }),
    write: (_db, sink) => {
      const write = sink.write;
      sink.write = (name, text) =>
        isManifest(name) ? write(name, text) : Promise.reject(new Error('disk full'));
    },
    'read-back mismatch': (_db, sink, files) => {
      sink.read = async (name) => {
        const text = files.get(name) ?? null;
        return text !== null && !isManifest(name) ? `${text} ` : text;
      };
    },
    'manifest write': (_db, sink) => {
      const write = sink.write;
      sink.write = (name, text) =>
        isManifest(name) ? Promise.reject(new Error('disk full')) : write(name, text);
    },
  };
  const expectedCode = {
    build: 'invalid',
    write: null,
    'read-back mismatch': 'checksum',
    'manifest write': null,
  };

  it.each(Object.keys(inject) as (keyof typeof expectedCode)[])(
    'a failure at %s keeps the previous set intact and records the error',
    async (step) => {
      const db = await seededDb();
      const { sink, files } = memorySink();
      await createBackup(db, { sink, now: NOW });
      const before = new Map(files);

      await createDeck(db, { title: 'Changed' });
      await inject[step]?.(db, sink, files);
      await expect(createBackup(db, { sink, now: NOW + 2 * HOUR })).rejects.toThrow();

      expect(files).toEqual(before);
      expect(await setting(db, SETTING_KEYS.backupLastError)).toMatchObject({
        at: NOW + 2 * HOUR,
        code: expectedCode[step],
      });
      expect(await setting(db, SETTING_KEYS.backupLastAttemptAt)).toBe(NOW + 2 * HOUR);
      expect(await setting(db, SETTING_KEYS.backupLastVerifiedAt)).toBe(NOW);
      expect(await setting(db, SETTING_KEYS.lastBackupAt)).toBe(NOW);
    },
  );

  it('the next good backup clears the recorded error', async () => {
    const db = await seededDb();
    const { sink } = memorySink();
    const write = sink.write;
    sink.write = () => Promise.reject(new Error('disk full'));
    await expect(createBackup(db, { sink, now: NOW })).rejects.toThrow('disk full');
    sink.write = write;
    await createBackup(db, { sink, now: NOW + HOUR });
    expect(await setting(db, SETTING_KEYS.backupLastError)).toBeNull();
  });

  it('prunes older automatic sets after a verified write and keeps manual ones', async () => {
    const db = await seededDb();
    const { sink, files } = memorySink();
    await createBackup(db, { sink, now: NOW - 10 * HOUR, reason: 'manual' });
    for (let h = 6; h >= 0; h--) {
      await createDeck(db, { title: `Deck ${h}` });
      await createBackup(db, { sink, now: NOW - h * HOUR, reason: 'auto' });
    }
    const reasons = [...files.entries()]
      .filter(([name]) => isManifest(name))
      .map(([, text]) => (JSON.parse(text) as { reason: string }).reason);
    expect(reasons.sort()).toEqual(['auto', 'auto', 'auto', 'auto', 'auto', 'manual']);
    expect(files.size).toBe(12);
  });
});

describe('createBackup through the manual sinks', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    delete (window as { showSaveFilePicker?: unknown }).showSaveFilePicker;
  });

  /** A save dialog whose saved file reads back as written, or altered. */
  function fakeSaveDialog(alter = (text: string) => text) {
    let saved = '';
    const handle = {
      kind: 'file',
      name: 'picked.json',
      createWritable: async () => ({
        write: async (blob: Blob) => {
          saved = await blob.text();
        },
        close: async () => {},
      }),
      getFile: async () => new File([alter(saved)], 'picked.json'),
    };
    Object.assign(window, { showSaveFilePicker: vi.fn(async () => handle) });
  }

  it('a save dialog backup counts as verified once the saved file reads back unchanged', async () => {
    const db = await seededDb();
    fakeSaveDialog();
    const result = await createBackup(db, { now: NOW });
    expect(result).toMatchObject({ status: 'saved', verified: true });
    expect(await setting(db, SETTING_KEYS.backupLastVerifiedAt)).toBe(NOW);
    expect(await setting(db, SETTING_KEYS.lastBackupAt)).toBe(NOW);
  });

  it('a saved file that reads back changed does not count as a backup', async () => {
    const db = await seededDb();
    fakeSaveDialog((text) => text.replace('"cards"', '"cardz"'));
    const error = await createBackup(db, { now: NOW }).catch((e: unknown) => e);
    expect(error).toMatchObject({ code: 'checksum' });
    expect(backupErrorMessage(error)).toMatch(/could not be read back unchanged/);
    expect(await setting(db, SETTING_KEYS.lastBackupAt)).toBeNull();
    expect(await setting(db, SETTING_KEYS.backupLastVerifiedAt)).toBeNull();
    expect(await setting(db, SETTING_KEYS.backupLastError)).toMatchObject({ code: 'checksum' });
  });

  it('a download is recorded as written but not verified', async () => {
    const db = await seededDb();
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const result = await createBackup(db, { now: NOW });
    expect(click).toHaveBeenCalledOnce();
    expect(result).toMatchObject({ status: 'downloaded', verified: false });
    expect(await setting(db, SETTING_KEYS.lastBackupAt)).toBe(NOW);
    expect(await setting(db, SETTING_KEYS.backupLastVerifiedAt)).toBeNull();
  });
});

describe('reading a bundle file', () => {
  it('refuses an oversized file without reading it', async () => {
    const text = vi.fn(async () => '{}');
    const huge = Object.assign(new Blob(['{"schema"']), { text });
    Object.defineProperty(huge, 'size', { value: MAX_BUNDLE_BYTES + 1 });

    const result = await readBundleFile(huge);
    expect(result).toEqual({
      ok: false,
      errors: [backupErrorMessage(new BackupError('size', ''))],
    });
    expect(result.ok ? '' : result.errors[0]).toMatch(/larger than 512/);
    expect((await sniffImportFile(huge)).kind).toBe('bundle');
    expect(text).not.toHaveBeenCalled();
  });

  it('names a bundle made by a newer app instead of listing schema errors', async () => {
    const newer = JSON.stringify({ schema: 'daz-gizmo/bundle', version: BUNDLE_VERSION + 1 });
    const result = await readBundleFile(new Blob([newer]));
    expect(result.ok ? [] : result.errors).toEqual([
      backupErrorMessage(new BackupError('incompatible', '')),
    ]);
  });

  it('reports a file that cannot be read', async () => {
    const broken = Object.assign(new Blob(['x']), {
      text: () => Promise.reject(new Error('gone')),
    });
    expect(await readBundleFile(broken)).toEqual({
      ok: false,
      errors: ['The file could not be read.'],
    });
  });

  it('gives every error code its own sentence', () => {
    const sentences = BACKUP_ERROR_CODES.map((code) =>
      backupErrorMessage(new BackupError(code, 'x')),
    );
    expect(new Set(sentences).size).toBe(BACKUP_ERROR_CODES.length);
  });
});
