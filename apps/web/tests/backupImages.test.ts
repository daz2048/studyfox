import { describe, expect, it } from 'vitest';
import { BackupError, mediaFileName, parseBackupManifest, sha256Hex } from '@julia-studyfox/core';
import type { AppDb } from '../src/db/dexie.ts';
import { putMediaBlob } from '../src/db/repositories/media.ts';
import { createBackup } from '../src/features/importExport/backup.ts';
import { storeImages, type ImageEntry } from '../src/features/importExport/backupImages.ts';
import type { BackupSink, MediaStore } from '../src/features/importExport/backupSinks.ts';
import { importBundle } from '../src/features/importExport/importBundle.ts';
import { readBlob } from '../src/lib/binary.ts';
import { inPool } from '../src/lib/pool.ts';
import { freshDb, makeBundle, NOW } from './helpers.ts';

const HOUR = 3_600_000;
const isManifest = (name: string) => name.endsWith('.manifest.json');

/** An image folder in memory that logs what is written and removed; tests replace its methods to inject failures. */
function memoryMedia(log: string[] = []) {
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
function memorySink(media?: MediaStore, log: string[] = []) {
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

/** A second image next to the fixture's, stored the way pasting one stores it. */
async function addImage(db: AppDb, bytes: number[]): Promise<ImageEntry> {
  const data = new Uint8Array(bytes);
  const row = await putMediaBlob(db, new Blob([data], { type: 'image/jpeg' }), {
    mime: 'image/jpeg',
  });
  return { id: row.id, mime: 'image/jpeg', size: data.byteLength };
}

const entriesOf = async (db: AppDb): Promise<ImageEntry[]> =>
  (await db.media.toArray()).map(({ id, mime, size }) => ({ id, mime, size }));

async function seededDb(): Promise<AppDb> {
  const db = freshDb();
  await importBundle(db, await makeBundle());
  return db;
}

describe('storeImages', () => {
  it('writes each image once as <sha256>.<ext> and nothing the second time', async () => {
    const db = await seededDb();
    const second = await addImage(db, [1, 2, 3, 4, 5]);
    const entries = await entriesOf(db);
    expect(entries).toHaveLength(2);
    const { store, files, log } = memoryMedia();

    const first = await storeImages(db, store, entries);
    expect(first).toEqual({ referenced: 2, inFolder: 2, written: 2, missing: [] });
    expect([...files.keys()].sort()).toEqual(
      entries.map((e) => mediaFileName(e.id, e.mime)).sort(),
    );
    expect(files.get(`${second.id}.jpg`)).toEqual(new Uint8Array([1, 2, 3, 4, 5]));

    log.length = 0;
    expect(await storeImages(db, store, entries)).toEqual({
      referenced: 2,
      inFolder: 2,
      written: 0,
      missing: [],
    });
    expect(log).toEqual([]);
  });

  it('writes a file again when the one there has the wrong size', async () => {
    const db = await seededDb();
    const [entry] = await entriesOf(db);
    if (!entry) throw new Error('fixture lost its image');
    const { store, files, log } = memoryMedia();
    await storeImages(db, store, [entry]);
    const good = files.get(mediaFileName(entry.id, entry.mime));
    files.set(mediaFileName(entry.id, entry.mime), new Uint8Array([0]));

    log.length = 0;
    expect((await storeImages(db, store, [entry])).written).toBe(1);
    expect(files.get(mediaFileName(entry.id, entry.mime))).toEqual(good);
  });

  it('lists images the library has no good bytes for, and writes nothing for them', async () => {
    const db = await seededDb();
    const [good] = await entriesOf(db);
    if (!good) throw new Error('fixture lost its image');
    // Listed by a bundle but never loaded, and one whose stored bytes no longer match their id.
    const unloaded = 'b'.repeat(64);
    const damaged = 'c'.repeat(64);
    await db.media.put({ id: unloaded, mime: 'image/png', size: 10 });
    await db.media.put({
      id: damaged,
      mime: 'image/png',
      size: 3,
      blob: new Uint8Array([7, 7, 7]).buffer,
    });
    const entries = [...(await entriesOf(db))];
    const { store, files } = memoryMedia();

    const outcome = await storeImages(db, store, entries);
    expect(outcome).toEqual({
      referenced: 3,
      inFolder: 1,
      written: 1,
      missing: [unloaded, damaged].sort(),
    });
    expect([...files.keys()]).toEqual([mediaFileName(good.id, good.mime)]);
  });

  it('refuses a file that does not read back as the image, and removes it', async () => {
    const db = await seededDb();
    const [entry] = await entriesOf(db);
    if (!entry) throw new Error('fixture lost its image');
    const { store, files } = memoryMedia();
    const write = store.write;
    store.write = async (name, data) => {
      await write(name, data);
      files.set(name, new Uint8Array([9, 9, 9]));
    };

    const error = await storeImages(db, store, [entry]).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(BackupError);
    expect(error).toMatchObject({ code: 'checksum' });
    expect(files.size).toBe(0);
  });
});

describe('createBackup with an image folder', () => {
  it('writes the images before the bundle and the bundle before the manifest, and records them', async () => {
    const db = await seededDb();
    const log: string[] = [];
    const media = memoryMedia(log);
    const { sink, files } = memorySink(media.store, log);

    const result = await createBackup(db, { sink, now: NOW });
    expect(result.images).toEqual({ referenced: 1, inFolder: 1, written: 1, missing: 0 });
    expect(log.map((entry) => entry.split(' ')[0])).toEqual(['image', 'bundle', 'manifest']);

    const manifestName = [...files.keys()].find(isManifest) ?? '';
    const manifest = parseBackupManifest(JSON.parse(files.get(manifestName) ?? ''));
    expect(manifest.ok && manifest.value.media).toEqual({
      referenced: 1,
      inFolder: 1,
      missing: [],
    });
    // The bundle stays text only: the image is a file beside it.
    const bundle = JSON.parse(files.get(manifest.ok ? manifest.value.bundle.file : '') ?? '');
    expect(bundle.media[0]).not.toHaveProperty('dataBase64');
  });

  it('writes no image file and no new set when nothing changed', async () => {
    const db = await seededDb();
    const log: string[] = [];
    const { sink, files } = memorySink(memoryMedia(log).store, log);
    await createBackup(db, { sink, now: NOW });

    log.length = 0;
    const again = await createBackup(db, { sink, now: NOW + HOUR });
    expect(again.status).toBe('unchanged');
    expect(again.images).toMatchObject({ written: 0, inFolder: 1 });
    expect(log).toEqual([]);
    expect([...files.keys()].filter(isManifest)).toHaveLength(1);
  });

  it('puts back an image file that was deleted without writing a new set', async () => {
    const db = await seededDb();
    const media = memoryMedia();
    const { sink } = memorySink(media.store);
    await createBackup(db, { sink, now: NOW });
    media.files.clear();

    const again = await createBackup(db, { sink, now: NOW + HOUR });
    expect(again.status).toBe('unchanged');
    expect(again.images).toMatchObject({ written: 1, inFolder: 1 });
    expect(media.files.size).toBe(1);
  });

  it('lists what could not be saved, and writes a new set once the bytes arrive', async () => {
    const db = await seededDb();
    const bytes = new Uint8Array([4, 5, 6]);
    const id = await sha256Hex(bytes);
    await db.media.put({ id, mime: 'image/png', size: bytes.byteLength });
    const media = memoryMedia();
    const { sink, files } = memorySink(media.store);

    const first = await createBackup(db, { sink, now: NOW });
    expect(first.images).toEqual({ referenced: 2, inFolder: 1, written: 1, missing: 1 });
    const manifestOf = (name: string) => {
      const parsed = parseBackupManifest(JSON.parse(files.get(name) ?? ''));
      return parsed.ok ? parsed.value : undefined;
    };
    const firstManifest = [...files.keys()].filter(isManifest).map(manifestOf)[0];
    expect(firstManifest?.media).toEqual({ referenced: 2, inFolder: 1, missing: [id] });

    // Same cards, same text: only the image bytes changed, which the set has to record.
    await putMediaBlob(db, new Blob([bytes]), { id, mime: 'image/png' });
    const second = await createBackup(db, { sink, now: NOW + HOUR });
    expect(second.status).toBe('saved');
    expect(second.images).toEqual({ referenced: 2, inFolder: 2, written: 1, missing: 0 });
    const newest = [...files.keys()].filter(isManifest).map(manifestOf);
    expect(newest.map((m) => m?.media?.missing.length).sort()).toEqual([0, 1]);
  });

  it('writes a first set with the image block after a set made without a media folder', async () => {
    const db = await seededDb();
    const { sink: plain, files } = memorySink();
    await createBackup(db, { sink: plain, now: NOW });

    const { sink } = memorySink(memoryMedia().store);
    // Same set folder, now with images: the earlier set knows nothing of them.
    const both: BackupSink = { ...plain, media: sink.media as MediaStore };
    const result = await createBackup(db, { sink: both, now: NOW + HOUR });
    expect(result.status).toBe('saved');
    expect([...files.keys()].filter(isManifest)).toHaveLength(2);
  });

  it('leaves no set behind when an image cannot be written', async () => {
    const db = await seededDb();
    const media = memoryMedia();
    media.store.write = async () => {
      throw new DOMException('disk full', 'QuotaExceededError');
    };
    const { sink, files } = memorySink(media.store);

    await expect(createBackup(db, { sink, now: NOW })).rejects.toMatchObject({
      name: 'QuotaExceededError',
    });
    expect(files.size).toBe(0);
  });

  it('keeps sets without an image folder exactly as before', async () => {
    const db = await seededDb();
    const { sink, files } = memorySink();
    const result = await createBackup(db, { sink, now: NOW });
    expect(result.images).toBeUndefined();
    const manifestName = [...files.keys()].find(isManifest) ?? '';
    expect(JSON.parse(files.get(manifestName) ?? '')).not.toHaveProperty('media');
    expect((await createBackup(db, { sink, now: NOW + HOUR })).status).toBe('unchanged');
  });
});

describe('inPool', () => {
  it('runs at most `limit` at once and starts nothing new after a failure', async () => {
    let running = 0;
    let peak = 0;
    let started = 0;
    const work = async (i: number) => {
      started++;
      running++;
      peak = Math.max(peak, running);
      await Promise.resolve();
      await Promise.resolve();
      running--;
      if (i === 2) throw new Error('boom');
    };
    await expect(inPool([0, 1, 2, 3, 4, 5, 6, 7, 8, 9], 3, work)).rejects.toThrow('boom');
    expect(peak).toBeLessThanOrEqual(3);
    expect(started).toBeLessThan(10);
  });
});
