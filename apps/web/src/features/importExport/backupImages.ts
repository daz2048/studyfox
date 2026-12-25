import { BackupError, mediaFileName, sha256Hex, type BackupManifest } from '@julia-studyfox/core';
import type { AppDb } from '../../db/dexie.ts';
import { readBlob } from '../../lib/binary.ts';
import { inPool } from '../../lib/pool.ts';
import type { MediaStore } from './backupSinks.ts';

/** An image a bundle lists: what a backup needs to find or write its file. */
export interface ImageEntry {
  id: string;
  mime: string;
  size: number;
}

/** What a backup did about the images its bundle lists. */
export interface ImageOutcome {
  referenced: number;
  /** Listed images that have their file in the folder now. */
  inFolder: number;
  /** Files this backup wrote; the others were already there. */
  written: number;
  /** Listed images with no file in the folder because the library holds no good bytes for them, sorted. */
  missing: string[];
}

const CHECK_PARALLEL = 16;
const WRITE_PARALLEL = 4;

/**
 * Makes sure every image the bundle lists has its file in the folder, and writes only the ones that do not
 * (a file counts as there when it has the expected size; hashes are checked when a file is written and when it is
 * restored). A written file is read back and hashed before it counts. Images the library holds no good bytes for
 * cannot be saved: they are returned as `missing`, never skipped silently.
 */
export async function storeImages(
  db: AppDb,
  store: MediaStore,
  entries: readonly ImageEntry[],
): Promise<ImageOutcome> {
  const present = new Set(await store.names());
  const absent: ImageEntry[] = [];
  await inPool(entries, CHECK_PARALLEL, async (entry) => {
    const name = mediaFileName(entry.id, entry.mime);
    if (!present.has(name) || (await store.size(name)) !== entry.size) absent.push(entry);
  });

  const missing: string[] = [];
  let written = 0;
  await inPool(absent, WRITE_PARALLEL, async (entry) => {
    if (await writeImage(db, store, entry)) written++;
    else missing.push(entry.id);
  });
  return {
    referenced: entries.length,
    inFolder: entries.length - missing.length,
    written,
    missing: missing.sort(),
  };
}

/** Writes one image from the library and checks the file; `false` when the library has no good bytes for it. */
async function writeImage(db: AppDb, store: MediaStore, entry: ImageEntry): Promise<boolean> {
  const row = await db.media.get(entry.id);
  if (!row?.blob) return false;
  const data = await readBlob(row.blob);
  // The id is the hash of the bytes; a library copy that no longer matches is not worth keeping under that name.
  if ((await sha256Hex(data)) !== entry.id) return false;

  const name = mediaFileName(entry.id, entry.mime);
  await store.write(name, new Blob([data], { type: entry.mime }));
  const stored = await store.read(name);
  if (stored && (await sha256Hex(await readBlob(stored))) === entry.id) return true;
  await store.remove(name).catch(() => {});
  throw new BackupError('checksum', 'an image file could not be read back unchanged');
}

/** The manifest's `media` block; a library without images has none. */
export function imagesBlock(outcome: ImageOutcome): BackupManifest['media'] {
  if (outcome.referenced === 0) return undefined;
  const { referenced, inFolder, missing } = outcome;
  return { referenced, inFolder, missing };
}

/** True when two manifests describe the same images; a manifest with no block describes none. */
export function sameImages(a: BackupManifest['media'], b: BackupManifest['media']): boolean {
  const none = { referenced: 0, inFolder: 0, missing: [] as string[] };
  const [x, y] = [a ?? none, b ?? none];
  const [mx, my] = [[...x.missing].sort(), [...y.missing].sort()];
  return (
    x.referenced === y.referenced &&
    x.inFolder === y.inFolder &&
    mx.length === my.length &&
    mx.every((id, i) => id === my[i])
  );
}
