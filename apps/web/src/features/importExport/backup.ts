import { getProfileName } from '../profile/name.ts';
import {
  BACKUP_MANIFEST_SCHEMA_ID,
  BACKUP_MANIFEST_VERSION,
  BACKUP_ERROR_CODES,
  BackupError,
  checkBundleIntegrity,
  emptyBundle,
  parseBackupManifest,
  parseBundle,
  selectBackupsToKeep,
  sha256Hex,
  stableStringify,
  utf8Bytes,
  type BackupCounts,
  type BackupManifest,
  type BackupReason,
  type ExportBundle,
} from '@julia-studyfox/core';
import type { AppDb } from '../../db/dexie.ts';
import { tableCounts } from '../../db/repositories/counts.ts';
import { getSetting, setSetting, SETTING_KEYS } from '../../db/repositories/settings.ts';
import { bytesToBase64, readBlob } from '../../lib/binary.ts';
import type { SaveKind } from '../../lib/fileAccess.ts';
import { i18n } from '../../i18n/index.ts';
import { fileStamp, formatBytes } from '../../lib/format.ts';
import { newId } from '../../lib/ids.ts';
import { SEED_ID } from '../gems/rules.ts';
import { buildInfo } from '../releases/buildInfo.ts';
import { cappedMs } from '../history/sessions.ts';
import { loadSavedStudySettings } from '../settings/studySettings.ts';
import { BackupFolderError } from './backupFolder.ts';
import { imagesBlock, sameImages, storeImages } from './backupImages.ts';
import { manualBackupSink, type BackupSink } from './backupSinks.ts';

export interface BackupOptions {
  /**
   * Embed card image bytes as base64. Off by default: backups stay small and text-only. Uploaded
   * mascots are always embedded, since nothing else could bring them back.
   */
  includeMedia?: boolean;
  now?: number;
  /** Where the backup goes; today's save dialog, or a download, when omitted. */
  sink?: BackupSink;
  /** Recorded in the manifest; `manual` (the default) sets are never pruned. */
  reason?: BackupReason;
}

export const backupFileName = (now: number) => `julia-studyfox-backup-${fileStamp(now)}.json`;

/** The sidecar written next to a bundle: `x.json` becomes `x.manifest.json`. */
export const manifestFileName = (bundleFile: string) =>
  `${bundleFile.replace(/\.json$/, '')}.manifest.json`;

/** Image addresses copied from Gizmo's CDN can carry signed query parameters; backups keep only the address. */
export const withoutQuery = (url: string): string => url.split(/[?#]/, 1)[0] ?? '';

/** One image row as a backup needs it: its details, and its bytes only when they are to be embedded. */
interface MediaEntry {
  id: string;
  mime: string;
  size: number;
  sourceUrl?: string;
  /** The library holds bytes for this image (an uploaded mascot is only backed up when it does). */
  stored: boolean;
  bytes?: Blob | ArrayBuffer;
}

/** Reads every content table (and the saved settings) in one transaction so the backup is a consistent snapshot. */
export async function buildBackupBundle(
  db: AppDb,
  opts: BackupOptions = {},
): Promise<ExportBundle> {
  const now = opts.now ?? Date.now();
  // Image bytes are read one row at a time and kept only when they go into the file (embedded images and uploaded
  // mascots), so a backup of a large library never holds every image in memory.
  const media: MediaEntry[] = [];
  const {
    folders,
    decks,
    cards,
    schedule,
    reviewLogs,
    deletions,
    study,
    mascots,
    mascot,
    gemLedger,
    profileName,
  } = await db.transaction('r', [...db.contentTables, db.settings], async () => {
    const mascots = await db.mascots.toArray();
    const mascotIds = new Set(mascots.map((m) => m.id));
    const [
      folders,
      decks,
      cards,
      schedule,
      reviewLogs,
      deletions,
      study,
      mascot,
      gemLedger,
      profileName,
    ] = await Promise.all([
      db.folders.toArray(),
      db.decks.toArray(),
      db.cards.toArray(),
      db.schedule.toArray(),
      db.reviewLogs.toArray(),
      db.deletions.toArray(),
      loadSavedStudySettings(db),
      getSetting<unknown>(db, SETTING_KEYS.mascot, undefined),
      db.gemLedger.toArray(),
      getProfileName(db),
      db.media.each((row) => {
        media.push({
          id: row.id,
          mime: row.mime,
          size: row.size,
          ...(row.sourceUrl ? { sourceUrl: row.sourceUrl } : {}),
          stored: row.blob !== undefined,
          ...(row.blob && (opts.includeMedia || mascotIds.has(row.id)) ? { bytes: row.blob } : {}),
        });
      }),
    ]);
    return {
      folders,
      decks,
      cards,
      schedule,
      reviewLogs,
      deletions,
      study,
      mascots,
      mascot,
      gemLedger,
      profileName,
    };
  });

  const cardIds = new Set(cards.map((c) => c.id));
  const liveIds = { card: cardIds, deck: new Set(decks.map((d) => d.id)) };
  // A deletion contradicted by a live item (which no normal path creates) would fail the integrity check.
  const kept = deletions.filter((d) => !liveIds[d.kind].has(d.id));
  const historyIds = new Set([
    ...cardIds,
    ...kept.filter((d) => d.kind === 'card').map((d) => d.id),
  ]);
  const bundle = emptyBundle('app-backup', now);
  bundle.folders = folders;
  bundle.decks = decks;
  bundle.cards = cards.map(({ contentHash: _hash, ...card }) => card);
  // Rows pointing at a missing card would make the file fail its own integrity check; review history
  // of a deleted card is kept, since its deletion record travels with it.
  bundle.schedule = schedule.filter((s) => cardIds.has(s.cardId));
  bundle.reviewLogs = reviewLogs.filter((l) => historyIds.has(l.cardId));
  bundle.deletions = kept;
  bundle.gemLedger = gemLedger;
  const settings = {
    ...(Object.keys(study).length > 0 ? { study } : {}),
    ...(typeof mascot === 'string' ? { appearance: { mascot } } : {}),
    ...(profileName ? { profile: { name: profileName } } : {}),
  };
  if (Object.keys(settings).length > 0) bundle.settings = settings;
  const stored = new Set(media.filter((m) => m.stored).map((m) => m.id));
  bundle.mascots = mascots.filter((m) => stored.has(m.id));
  bundle.media = await Promise.all(
    media.map(async (m) => ({
      id: m.id,
      mime: m.mime,
      size: m.size,
      ...(m.sourceUrl && withoutQuery(m.sourceUrl) ? { sourceUrl: withoutQuery(m.sourceUrl) } : {}),
      ...(m.bytes ? { dataBase64: bytesToBase64(new Uint8Array(await readBlob(m.bytes))) } : {}),
    })),
  );
  return bundle;
}

/** One record per line inside each array: valid JSON that stays compact and diffs well in git. */
export function serializeBundle(bundle: ExportBundle): string {
  const lines = Object.entries(bundle).map(([key, value]) =>
    Array.isArray(value)
      ? value.length === 0
        ? `${JSON.stringify(key)}:[]`
        : `${JSON.stringify(key)}:[\n${value.map((v) => JSON.stringify(v)).join(',\n')}\n]`
      : `${JSON.stringify(key)}:${JSON.stringify(value)}`,
  );
  return `{\n${lines.join(',\n')}\n}\n`;
}

/** Largest bundle file the app opens: checked before reading, so a huge file is never loaded whole. */
export const MAX_BUNDLE_BYTES = 512 * 1024 * 1024;

/** The plain sentence for a backup problem; each BackupError code has its own. */
export function backupErrorMessage(error: unknown): string {
  if (error instanceof BackupFolderError) {
    return error.code === 'missing'
      ? i18n.t('importExport:backup.errors.folderMissing', { name: error.folderName })
      : i18n.t('importExport:backup.errors.folderPermission', { name: error.folderName });
  }
  if (!(error instanceof BackupError))
    return error instanceof Error ? error.message : String(error);
  switch (error.code) {
    case 'size':
      return i18n.t('importExport:backup.errors.size', { limit: formatBytes(MAX_BUNDLE_BYTES) });
    case 'invalid':
      return i18n.t('importExport:backup.errors.invalid', { detail: error.message });
    case 'incompatible':
      return i18n.t('importExport:backup.errors.incompatible');
    case 'checksum':
      return i18n.t('importExport:backup.errors.checksum');
    case 'crypto':
      return i18n.t('importExport:backup.errors.crypto');
  }
}

/** The manifest before verification; `verified` is added only once every check passed. */
export type BackupManifestDraft = Omit<BackupManifest, 'verified'>;

/** One backup ready to write: the bundle text, its checksums and its manifest. */
export interface BackupSet {
  fileName: string;
  manifestName: string;
  text: string;
  /** UTF-8 size of `text`. */
  bytes: number;
  sha256: string;
  /** sha-256 of the bundle without `exportedAt`: equal means the data did not change. */
  contentHash: string;
  manifest: BackupManifestDraft;
}

export interface BackupSetMeta {
  now: number;
  reason: BackupReason;
  installId: string;
  appVersion: string;
}

/** The checks a restore runs: valid JSON, the bundle schema and its integrity rules. */
function checkBundleText(text: string): ExportBundle {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (e) {
    throw new BackupError('invalid', 'not valid JSON', { cause: e });
  }
  const parsed = parseBundle(json);
  if (!parsed.ok) throw new BackupError('invalid', String(parsed.errors[0]));
  const integrity = checkBundleIntegrity(parsed.value);
  if (integrity.errors.length > 0) throw new BackupError('invalid', String(integrity.errors[0]));
  return parsed.value;
}

const countsOf = (bundle: ExportBundle): BackupCounts => ({
  folders: bundle.folders.length,
  decks: bundle.decks.length,
  cards: bundle.cards.length,
  schedule: bundle.schedule.length,
  reviewLogs: bundle.reviewLogs.length,
  media: bundle.media.length,
  deletions: bundle.deletions.length,
});

/** Serialises and self-validates a bundle and describes it in a manifest. Pure: no database, no files. */
export async function buildBackupSet(
  bundle: ExportBundle,
  meta: BackupSetMeta,
): Promise<BackupSet> {
  const text = serializeBundle(bundle);
  const checked = checkBundleText(text);
  const bytes = utf8Bytes(text);
  const { exportedAt: _exportedAt, ...content } = bundle;
  const [sha256, contentHash] = await Promise.all([
    sha256Hex(bytes),
    sha256Hex(stableStringify(content)),
  ]);
  const fileName = backupFileName(meta.now);
  return {
    fileName,
    manifestName: manifestFileName(fileName),
    text,
    bytes: bytes.length,
    sha256,
    contentHash,
    manifest: {
      schema: BACKUP_MANIFEST_SCHEMA_ID,
      version: BACKUP_MANIFEST_VERSION,
      installId: meta.installId,
      createdAt: meta.now,
      reason: meta.reason,
      appVersion: meta.appVersion,
      bundle: { file: fileName, bytes: bytes.length, sha256, bundleVersion: checked.version },
      contentHash,
      counts: countsOf(checked),
    },
  };
}

const withFileName = (set: BackupSet, fileName: string): BackupSet => ({
  ...set,
  fileName,
  manifestName: manifestFileName(fileName),
  manifest: { ...set.manifest, bundle: { ...set.manifest.bundle, file: fileName } },
});

/** Throws unless the stored text is exactly what was written and still passes the restore checks. */
export async function verifyStored(
  stored: string,
  expected: { bytes: number; sha256: string },
): Promise<void> {
  const bytes = utf8Bytes(stored);
  if (bytes.length !== expected.bytes || (await sha256Hex(bytes)) !== expected.sha256) {
    throw new BackupError(
      'checksum',
      `read back ${bytes.length} bytes that do not match the backup`,
    );
  }
  checkBundleText(stored);
}

export interface StoredBackupSet {
  manifestName: string;
  manifest: BackupManifest;
}

/** Complete sets in a sink, newest first by `createdAt`: a valid manifest whose bundle file exists. */
export async function listBackupSets(sink: BackupSink): Promise<StoredBackupSet[]> {
  const sets: StoredBackupSet[] = [];
  for (const name of await sink.list()) {
    if (!name.endsWith('.manifest.json')) continue;
    let json: unknown;
    try {
      json = JSON.parse((await sink.read(name)) ?? '');
    } catch {
      continue;
    }
    const parsed = parseBackupManifest(json);
    if (parsed.ok && (await sink.exists(parsed.value.bundle.file))) {
      sets.push({ manifestName: name, manifest: parsed.value });
    }
  }
  return sets.sort((a, b) => b.manifest.createdAt - a.manifest.createdAt);
}

/** True when the set's bundle still reads back as exactly what its manifest describes and would restore. */
async function storedBundleIsSound(sink: BackupSink, manifest: BackupManifest): Promise<boolean> {
  const stored = await sink.read(manifest.bundle.file);
  if (stored === null) return false;
  try {
    await verifyStored(stored, manifest.bundle);
    return true;
  } catch (e) {
    if (e instanceof BackupError) return false;
    throw e;
  }
}

/** `name`, or `name-2.json`, `name-3.json`… when a set already uses the minute stamp. */
async function freeFileName(sink: BackupSink, name: string): Promise<string> {
  for (let n = 1; n <= 100; n++) {
    const candidate = n === 1 ? name : name.replace(/\.json$/, `-${n}.json`);
    if (!(await sink.exists(candidate)) && !(await sink.exists(manifestFileName(candidate)))) {
      return candidate;
    }
  }
  throw new Error(`no free backup file name for ${name}`);
}

/** Removes files of a failed attempt (names that were free before it); best effort. */
async function discard(sink: BackupSink, names: string[]): Promise<void> {
  for (const name of names) {
    try {
      if (await sink.exists(name)) await sink.remove(name);
    } catch {
      // An orphan without a manifest is ignored by restore and reported by backup:check.
    }
  }
}

/** Applies retention to this profile's automatic sets; runs only after a verified write. */
async function prune(sink: BackupSink, installId: string, now: number): Promise<void> {
  try {
    const sets = (await listBackupSets(sink)).map((s) => ({ ...s, ...s.manifest }));
    const { keep, remove } = selectBackupsToKeep(sets, now, installId);
    const kept = new Set(keep.flatMap((s) => [s.manifestName, s.manifest.bundle.file]));
    for (const set of remove) {
      // Manifest first: without it the set no longer exists, even if removing the bundle fails.
      for (const name of [set.manifestName, set.manifest.bundle.file]) {
        if (!kept.has(name)) await sink.remove(name);
      }
    }
  } catch {
    // Housekeeping only: a failure leaves extra sets behind, never fewer.
  }
}

async function backupInstallId(db: AppDb): Promise<string> {
  const stored = await getSetting<unknown>(db, SETTING_KEYS.backupInstallId, null);
  if (typeof stored === 'string' && stored.length > 0) return stored;
  const id = newId();
  await setSetting(db, SETTING_KEYS.backupInstallId, id);
  return id;
}

/** What `backupLastError` holds: the code and a short message, never card content. */
export interface BackupErrorRecord {
  at: number;
  code: BackupError['code'] | null;
  message: string;
  /** Set when the linked folder was the problem, so the sentence can name it. */
  folder?: { code: BackupFolderError['code']; name: string };
}

async function recordError(db: AppDb, at: number, error: unknown): Promise<void> {
  const record: BackupErrorRecord = {
    at,
    code: error instanceof BackupError ? error.code : null,
    message: (error instanceof Error ? error.message : String(error)).slice(0, 300),
    ...(error instanceof BackupFolderError
      ? { folder: { code: error.code, name: error.folderName } }
      : {}),
  };
  await setSetting(db, SETTING_KEYS.backupLastError, record).catch(() => {});
}

/** The stored failure, or `null` when the value is missing or not a record this app wrote. */
export function parseBackupErrorRecord(value: unknown): BackupErrorRecord | null {
  if (typeof value !== 'object' || value === null) return null;
  const { at, code, message, folder } = value as Partial<BackupErrorRecord>;
  if (typeof at !== 'number' || typeof message !== 'string') return null;
  const known =
    typeof code === 'string' && (BACKUP_ERROR_CODES as readonly string[]).includes(code);
  const named =
    typeof folder === 'object' &&
    folder !== null &&
    (folder.code === 'permission' || folder.code === 'missing') &&
    typeof folder.name === 'string';
  return {
    at,
    code: known ? code : null,
    message,
    ...(named ? { folder } : {}),
  };
}

/**
 * Forgets a stored failure about the linked folder (permission refused, folder gone) once the folder was reconnected
 * or another one chosen: the failure was about a state that no longer holds. Other failures stay until a backup works.
 */
export async function clearFolderFailure(db: AppDb): Promise<void> {
  const record = parseBackupErrorRecord(
    await getSetting<unknown>(db, SETTING_KEYS.backupLastError, null),
  );
  if (record?.folder) await db.settings.delete(SETTING_KEYS.backupLastError);
}

/** The plain sentence for a stored failure, in the active language. */
export function describeBackupFailure(record: BackupErrorRecord): string {
  if (record.folder) {
    return backupErrorMessage(new BackupFolderError(record.folder.code, record.folder.name));
  }
  if (record.code) return backupErrorMessage(new BackupError(record.code, record.message));
  return record.message;
}

/** Records a user backup that failed before `createBackup` could run, such as a refused folder permission. */
export async function recordBackupFailure(
  db: AppDb,
  error: unknown,
  now = Date.now(),
): Promise<void> {
  await setSetting(db, SETTING_KEYS.backupLastAttemptAt, now).catch(() => {});
  await recordError(db, now, error);
}

/** True when the library holds anything a wipe would destroy, and so anything worth a backup. */
export async function hasContent(db: AppDb): Promise<boolean> {
  const { folders, decks, cards, schedule, reviewLogs, media, deletions } = await tableCounts(db);
  if (folders + decks + cards + schedule + reviewLogs + media + deletions > 0) return true;
  const [gemLedger, mascots, study, mascot, profileName] = await Promise.all([
    db.gemLedger.toArray(),
    db.mascots.count(),
    loadSavedStudySettings(db),
    getSetting<unknown>(db, SETTING_KEYS.mascot, undefined),
    getProfileName(db),
  ]);
  return (
    gemLedger.some((entry) => entry.id !== SEED_ID) ||
    mascots > 0 ||
    Object.keys(study).length > 0 ||
    typeof mascot === 'string' ||
    typeof profileName === 'string'
  );
}

/** Runs one backup at a time across hooks and tabs. Where Web Locks is missing (tests), only within this page. */
let localQueue: Promise<unknown> = Promise.resolve();
function withBackupLock<T>(task: () => Promise<T>): Promise<T> {
  const locks = (navigator as Partial<Navigator>).locks;
  if (locks) return locks.request('studyfox:backup', task);
  const run = localQueue.then(task, task);
  localQueue = run.catch(() => {});
  return run;
}

/** Safety copies live in a place "Clear site data" also empties, so they never count as the user's backup. */
const tracksHealth = (reason: BackupReason): boolean => reason === 'manual' || reason === 'auto';

export interface BackupResult {
  /** `unchanged`: the newest set in the sink already holds this data, so nothing was written. */
  status: SaveKind | 'unchanged';
  fileName: string;
  /** True once the written file was read back and matched its checksum. */
  verified: boolean;
  counts: Record<'folders' | 'decks' | 'cards' | 'schedule' | 'reviewLogs' | 'media', number>;
  /** Only for a sink that keeps images as files (the linked folder): how many are there, how many this backup wrote, how many could not be saved. */
  images?: { referenced: number; inFolder: number; written: number; missing: number };
}

async function writeBackup(
  db: AppDb,
  sink: BackupSink,
  now: number,
  opts: BackupOptions,
): Promise<BackupResult> {
  const installId = await backupInstallId(db);
  const reason = opts.reason ?? 'manual';
  const bundle = await buildBackupBundle(db, { ...opts, now });
  let set = await buildBackupSet(bundle, { now, reason, installId, appVersion: buildInfo.version });
  const { deletions: _deletions, ...counts } = set.manifest.counts;

  // Images go first, then the bundle, then the manifest: a set never points at an image that is not in the folder.
  const outcome =
    sink.keepsSets && sink.media ? await storeImages(db, sink.media, bundle.media) : undefined;
  const block = outcome && imagesBlock(outcome);
  if (block) set = { ...set, manifest: { ...set.manifest, media: block } };
  const images = outcome && {
    referenced: outcome.referenced,
    inFolder: outcome.inFolder,
    written: outcome.written,
    missing: outcome.missing.length,
  };

  if (sink.keepsSets) {
    const newest = (await listBackupSets(sink))[0];
    if (
      newest?.manifest.contentHash === set.contentHash &&
      sameImages(newest.manifest.media, set.manifest.media) &&
      (await storedBundleIsSound(sink, newest.manifest))
    ) {
      if (tracksHealth(reason)) {
        await db.transaction('rw', db.settings, async () => {
          await setSetting(db, SETTING_KEYS.backupLastCheckedAt, now);
          await setSetting(db, SETTING_KEYS.backupLastVerifiedAt, newest.manifest.verified.at);
          await setSetting(db, SETTING_KEYS.backupLastContentHash, newest.manifest.contentHash);
          await setSetting(db, SETTING_KEYS.lastBackupAt, newest.manifest.verified.at);
          // The newest set is sound and holds this data, so an earlier failure no longer matters.
          await db.settings.delete(SETTING_KEYS.backupLastError);
        });
      }
      return {
        status: 'unchanged',
        fileName: newest.manifest.bundle.file,
        verified: true,
        counts,
        ...(images ? { images } : {}),
      };
    }
    set = withFileName(set, await freeFileName(sink, set.fileName));
  }

  let status: SaveKind;
  let verified = false;
  try {
    status = await sink.write(set.fileName, set.text);
    if (status === 'cancelled') return { status, fileName: set.fileName, verified, counts };
    const stored = await sink.read(set.fileName);
    if (stored !== null) {
      await verifyStored(stored, set);
      verified = true;
    } else if (sink.keepsSets) {
      throw new BackupError('checksum', 'the written file could not be read back');
    }
    if (sink.keepsSets) {
      const manifest: BackupManifest = {
        ...set.manifest,
        verified: { at: now, readBack: true, parsed: true, integrity: true },
      };
      const written = await sink.write(set.manifestName, `${JSON.stringify(manifest, null, 2)}\n`);
      if (written === 'cancelled') throw new Error('the manifest was not written');
    }
  } catch (e) {
    if (sink.keepsSets) await discard(sink, [set.manifestName, set.fileName]);
    throw e;
  }

  if (tracksHealth(reason)) {
    await db.transaction('rw', db.settings, async () => {
      await setSetting(db, SETTING_KEYS.lastBackupAt, now);
      if (verified) {
        await setSetting(db, SETTING_KEYS.backupLastVerifiedAt, now);
        await setSetting(db, SETTING_KEYS.backupLastContentHash, set.contentHash);
      }
      await db.settings.delete(SETTING_KEYS.backupLastError);
    });
  }
  if (sink.keepsSets) await prune(sink, installId, now);
  return { status, fileName: set.fileName, verified, counts, ...(images ? { images } : {}) };
}

/**
 * Builds, self-validates, writes and, where the sink can read it back, verifies a backup. A sink with an
 * image folder (the linked folder) first gets the image files that are not there yet.
 * `lastBackupAt` is recorded once the file was written (and passed verification when it could be
 * read back); `backupLastVerifiedAt` only after a read-back matched. An existing set with the same content
 * counts as this backup (restoring its verified evidence from the manifest) only while its bundle still
 * verifies and lists the same images; otherwise a fresh set is written beside it. Any failure is recorded in
 * `backupLastError` and leaves earlier sets untouched.
 */
export async function createBackup(db: AppDb, opts: BackupOptions = {}): Promise<BackupResult> {
  const now = opts.now ?? Date.now();
  const tracked = tracksHealth(opts.reason ?? 'manual');
  const sink = opts.sink ?? manualBackupSink();
  try {
    if (tracked) await setSetting(db, SETTING_KEYS.backupLastAttemptAt, now);
    // Sinks that keep sets are shared by tabs: name choice, write, clean-up and pruning must not interleave.
    // A save dialog is not locked, so an open dialog never holds up a backup elsewhere.
    return sink.keepsSets
      ? await withBackupLock(() => writeBackup(db, sink, now, opts))
      : await writeBackup(db, sink, now, opts);
  } catch (e) {
    if (tracked) await recordError(db, now, e);
    throw e;
  }
}

export const BACKUP_STALE_DAYS = 7;

/**
 * "Never backed up" waits for work that cannot simply be imported again: Public decks and Gizmo rescues can, so only
 * cards without an import origin (written here or brought from your own files) and study history count.
 */
export const FIRST_BACKUP_OWN_CARDS = 10;
export const FIRST_BACKUP_STUDY_MS = 30 * 60_000;

export async function hasWorkWorthBackingUp(db: AppDb): Promise<boolean> {
  let own = 0;
  await db.cards
    .filter((card) => card.origin === undefined)
    .until(() => own >= FIRST_BACKUP_OWN_CARDS)
    .each(() => {
      own += 1;
    });
  if (own >= FIRST_BACKUP_OWN_CARDS) return true;
  let studied = 0;
  await db.reviewLogs
    .toCollection()
    .until(() => studied >= FIRST_BACKUP_STUDY_MS)
    .each((log) => {
      studied += cappedMs(log);
    });
  return studied >= FIRST_BACKUP_STUDY_MS;
}

export type BackupStatus = 'never' | 'stale' | 'fresh';

export function backupStatus(lastBackupAt: number | null, now: number): BackupStatus {
  if (lastBackupAt === null) return 'never';
  return now - lastBackupAt > BACKUP_STALE_DAYS * 86_400_000 ? 'stale' : 'fresh';
}
