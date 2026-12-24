import { describe, expect, it } from 'vitest';
import { getSetting, SETTING_KEYS } from '../src/db/index.ts';
import { deleteAllData, tableCounts } from '../src/db/repositories/counts.ts';
import type { BackupSink } from '../src/features/importExport/backupSinks.ts';
import { importBundle } from '../src/features/importExport/importBundle.ts';
import {
  listSafetyCopies,
  MAX_SAFETY_COPIES,
  restoreSafetyCopy,
  SafetyCopyError,
  takeSafetyCopy,
} from '../src/features/importExport/safetyCopies.ts';
import { dumpDb, freshDb, makeBundle } from './helpers.ts';

/** A private store kept in memory; tests replace its methods to inject failures. */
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

async function seededDb() {
  const db = freshDb();
  await importBundle(db, await makeBundle());
  return db;
}

describe('safety copies', () => {
  it('writes a verified copy and leaves the backup reminder evidence alone', async () => {
    const db = await seededDb();
    const { sink, files } = memorySink();
    await takeSafetyCopy(db, 'pre-delete', sink);
    const [copy] = await listSafetyCopies(sink);
    expect(copy?.manifest.reason).toBe('pre-delete');
    expect(copy?.manifest.verified.readBack).toBe(true);
    expect(files.size).toBe(2);
    expect(await getSetting(db, SETTING_KEYS.lastBackupAt, null)).toBeNull();
    expect(await getSetting(db, SETTING_KEYS.backupLastVerifiedAt, null)).toBeNull();
  });

  it('needs no copy when the library is empty', async () => {
    const { sink, files } = memorySink();
    expect(await takeSafetyCopy(freshDb(), 'pre-restore', sink)).toBeNull();
    expect(files.size).toBe(0);
  });

  it('stops when the browser has no private storage or the write fails', async () => {
    const db = await seededDb();
    await expect(takeSafetyCopy(db, 'pre-delete', null)).rejects.toMatchObject({
      code: 'unavailable',
    });
    const { sink, files } = memorySink();
    sink.write = async (name, text) => {
      if (name.endsWith('.manifest.json')) throw new Error('quota exceeded');
      files.set(name, text);
      return 'saved';
    };
    const failure = await takeSafetyCopy(db, 'pre-delete', sink).catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(SafetyCopyError);
    expect(failure).toMatchObject({ code: 'failed' });
    expect(files.size).toBe(0);
  });

  it('keeps only the newest three', async () => {
    const db = await seededDb();
    const { sink } = memorySink();
    for (let i = 0; i < MAX_SAFETY_COPIES + 2; i++) {
      await db.cards.toCollection().modify((c) => {
        c.updatedAt += 1;
      });
      await takeSafetyCopy(db, 'pre-restore', sink);
    }
    expect(await listSafetyCopies(sink)).toHaveLength(MAX_SAFETY_COPIES);
  });

  it('undoes a replace-restore: counts and content come back exactly', async () => {
    const db = await seededDb();
    const before = await dumpDb(db);
    const { sink } = memorySink();
    await takeSafetyCopy(db, 'pre-restore', sink);
    const other = await makeBundle();
    other.decks = other.decks.slice(0, 1);
    other.cards = other.cards.filter((c) => c.deckId === other.decks[0]?.id);
    other.schedule = [];
    other.reviewLogs = [];
    await importBundle(db, other, { mode: 'replace' });
    expect(await dumpDb(db)).not.toEqual(before);

    const [copy] = await listSafetyCopies(sink);
    if (!copy) throw new Error('no safety copy');
    await restoreSafetyCopy(db, copy, sink);
    expect(await dumpDb(db)).toEqual(before);
  });

  it('undoes Delete all data, and the undo is itself undoable', async () => {
    const db = await seededDb();
    const before = await tableCounts(db);
    const { sink } = memorySink();
    await takeSafetyCopy(db, 'pre-delete', sink);
    await deleteAllData(db);
    expect((await tableCounts(db)).cards).toBe(0);

    const copy = (await listSafetyCopies(sink))[0];
    if (!copy) throw new Error('no safety copy');
    await restoreSafetyCopy(db, copy, sink);
    expect(await tableCounts(db)).toEqual(before);
    // the restore found an empty library, so it needed no extra copy
    expect(await listSafetyCopies(sink)).toHaveLength(1);

    await db.cards.toCollection().modify((c) => {
      c.updatedAt += 1;
    });
    await restoreSafetyCopy(db, copy, sink);
    expect((await listSafetyCopies(sink)).map((c) => c.manifest.reason)).toContain('pre-restore');
  });

  it('refuses a damaged copy without touching the library', async () => {
    const db = await seededDb();
    const { sink, files } = memorySink();
    await takeSafetyCopy(db, 'pre-delete', sink);
    const [copy] = await listSafetyCopies(sink);
    if (!copy) throw new Error('no safety copy');
    files.set(copy.manifest.bundle.file, '{"damaged":true}');
    const before = await tableCounts(db);
    await expect(restoreSafetyCopy(db, copy, sink)).rejects.toMatchObject({ code: 'unreadable' });
    expect(await tableCounts(db)).toEqual(before);
  });
});
