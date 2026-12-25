import { mimeForMediaExtension, parseMediaFileName, sha256Hex } from '@julia-studyfox/core';
import type { AppDb } from '../../db/dexie.ts';
import { putMediaBlob } from '../../db/repositories/media.ts';
import { readBlob } from '../../lib/binary.ts';
import { inPool } from '../../lib/pool.ts';
import type { MediaStore } from './backupSinks.ts';

export interface MediaLoadResult {
  loaded: number;
  alreadyHad: number;
  ignored: string[];
  mismatched: string[];
  /** When loading what the library lacks: listed images the source had no file for, sorted. Otherwise empty. */
  notFound: string[];
}

/** An image file on offer: its name, and a way to read it that may find it gone since the listing. */
interface MediaCandidate {
  name: string;
  read: () => Promise<Blob | null>;
}

const LOAD_PARALLEL = 4;

const emptyResult = (): MediaLoadResult => ({
  loaded: 0,
  alreadyHad: 0,
  ignored: [],
  mismatched: [],
  notFound: [],
});

/**
 * Loads image bytes from files named `<sha256>.<ext>`. Each file is checked against the hash in its name, so a
 * renamed or damaged file cannot end up under the wrong id. With `wanted`, only those ids are read and the
 * ones with no file are reported; files with any other name are left alone without comment.
 */
async function loadCandidates(
  db: AppDb,
  candidates: readonly MediaCandidate[],
  onProgress?: (done: number, total: number) => void,
  wanted?: ReadonlySet<string>,
): Promise<MediaLoadResult> {
  const result = emptyResult();
  const queue: { id: string; ext: string; candidate: MediaCandidate }[] = [];
  const queued = new Set<string>();
  for (const candidate of candidates) {
    const parsed = parseMediaFileName(candidate.name);
    if (!parsed) {
      if (!wanted) result.ignored.push(candidate.name);
    } else if ((!wanted || wanted.has(parsed.id)) && !queued.has(parsed.id)) {
      // A second file for the same image (another extension) adds nothing.
      queued.add(parsed.id);
      queue.push({ ...parsed, candidate });
    }
  }

  const found = new Set<string>();
  let done = 0;
  onProgress?.(0, queue.length);
  await inPool(queue, LOAD_PARALLEL, async ({ id, ext, candidate }) => {
    if ((await db.media.get(id))?.blob) {
      result.alreadyHad++;
      found.add(id);
    } else {
      const file = await candidate.read();
      if (file) {
        found.add(id);
        const data = await readBlob(file);
        if ((await sha256Hex(data)) !== id) {
          result.mismatched.push(candidate.name);
        } else {
          const mime = file.type || mimeForMediaExtension(ext) || 'application/octet-stream';
          await putMediaBlob(db, file, { id, mime, data });
          result.loaded++;
        }
      }
    }
    onProgress?.(++done, queue.length);
  });
  result.mismatched.sort();
  if (wanted) result.notFound = [...wanted].filter((id) => !found.has(id)).sort();
  return result;
}

/** Loads the image files a user picked (a folder or a multi-file selection). */
export function importMediaFiles(
  db: AppDb,
  files: readonly File[],
  onProgress?: (done: number, total: number) => void,
): Promise<MediaLoadResult> {
  return loadCandidates(
    db,
    files.map((file) => ({ name: file.name, read: async () => file })),
    onProgress,
  );
}

/**
 * Loads the images the library lists but holds no bytes for from a backup's image folder: only those files are
 * read, and the ones the folder does not have come back in `notFound`.
 */
export async function importMissingMedia(
  db: AppDb,
  store: MediaStore,
  onProgress?: (done: number, total: number) => void,
): Promise<MediaLoadResult> {
  const wanted = new Set(await db.media.filter((m) => !m.blob).primaryKeys());
  if (wanted.size === 0) return emptyResult();
  const names = await store.names();
  return loadCandidates(
    db,
    names.map((name) => ({ name, read: () => store.read(name) })),
    onProgress,
    wanted,
  );
}
