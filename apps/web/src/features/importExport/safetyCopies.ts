import type { BackupReason } from '@julia-studyfox/core';
import type { AppDb } from '../../db/dexie.ts';
import { tableCounts } from '../../db/repositories/counts.ts';
import { createBackup, listBackupSets, verifyStored, type StoredBackupSet } from './backup.ts';
import type { BackupSink } from './backupSinks.ts';
import { i18n } from '../../i18n/index.ts';
import {
  importBundle,
  validateBundle,
  type ImportResult,
  type PreparedBundle,
} from './importBundle.ts';
import { opfsAvailable, opfsSink } from './opfsSink.ts';

/** How many safety copies are kept; each new one pushes the oldest out. */
export const MAX_SAFETY_COPIES = 3;

export type SafetyReason = Extract<BackupReason, 'pre-restore' | 'pre-delete'>;

const SAFETY_REASONS: readonly BackupReason[] = ['pre-restore', 'pre-delete'];

/** A safety copy could not be made or read: the caller should stop unless the user chooses to go on without one. */
export class SafetyCopyError extends Error {
  constructor(
    /** `unreadable`: the copy being restored is missing or damaged, so going on without a new copy would not help. */
    readonly code: 'unavailable' | 'failed' | 'unreadable',
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'SafetyCopyError';
  }
}

/** Fired on `window` whenever the set of safety copies changes, so an open list can refresh. */
export const SAFETY_COPIES_CHANGED = 'studyfox:safety-copies-changed';

/** The plain sentence for a safety copy problem. */
export const safetyErrorMessage = (error: SafetyCopyError): string =>
  i18n.t(`importExport:safety.errors.${error.code}`, { detail: error.message });

/** The browser-private store for safety copies, or `null` where the browser has none. */
export const safetySink = (): BackupSink | null => (opfsAvailable() ? opfsSink() : null);

/** Safety copies in the sink, newest first. */
export async function listSafetyCopies(sink: BackupSink): Promise<StoredBackupSet[]> {
  return (await listBackupSets(sink)).filter((s) => SAFETY_REASONS.includes(s.manifest.reason));
}

/** Removes the oldest copies beyond the limit; manifest first, so a half-removed set is no longer listed. */
async function pruneSafetyCopies(sink: BackupSink): Promise<void> {
  try {
    for (const copy of (await listSafetyCopies(sink)).slice(MAX_SAFETY_COPIES)) {
      await sink.remove(copy.manifestName);
      await sink.remove(copy.manifest.bundle.file);
    }
  } catch {
    // Housekeeping only: a failure leaves extra copies behind, never fewer.
  }
}

/** True when the library holds anything a wipe would destroy. */
async function hasContent(db: AppDb): Promise<boolean> {
  const { folders, decks, cards, schedule, reviewLogs, media, deletions } = await tableCounts(db);
  return folders + decks + cards + schedule + reviewLogs + media + deletions > 0;
}

/**
 * Writes and verifies a copy of everything (images included) before a destructive action. Returns
 * `null` when there is nothing to protect. Throws `SafetyCopyError` when the copy cannot be made.
 */
export async function takeSafetyCopy(
  db: AppDb,
  reason: SafetyReason,
  sink: BackupSink | null = safetySink(),
): Promise<string | null> {
  if (!(await hasContent(db))) return null;
  if (!sink) throw new SafetyCopyError('unavailable', 'this browser has no private file storage');
  try {
    const result = await createBackup(db, { sink, reason, includeMedia: true });
    await pruneSafetyCopies(sink);
    window.dispatchEvent(new Event(SAFETY_COPIES_CHANGED));
    return result.fileName;
  } catch (e) {
    throw new SafetyCopyError('failed', e instanceof Error ? e.message : String(e), { cause: e });
  }
}

/** Replaces the library with a safety copy, after taking a fresh safety copy of what is there now. */
export async function restoreSafetyCopy(
  db: AppDb,
  copy: StoredBackupSet,
  sink: BackupSink | null = safetySink(),
  opts: { skipSafetyCopy?: boolean } = {},
): Promise<ImportResult> {
  if (!sink) throw new SafetyCopyError('unavailable', 'this browser has no private file storage');
  const text = await sink.read(copy.manifest.bundle.file);
  if (text === null) throw new SafetyCopyError('unreadable', 'the safety copy file is missing');
  let prepared: PreparedBundle;
  try {
    await verifyStored(text, copy.manifest.bundle);
    prepared = validateBundle(JSON.parse(text));
  } catch (e) {
    throw new SafetyCopyError('unreadable', 'the safety copy is damaged', { cause: e });
  }
  if (!prepared.ok) throw new SafetyCopyError('unreadable', prepared.errors[0] ?? 'invalid');
  // The text is already in memory, so making room for the new copy cannot lose the one being restored.
  if (!opts.skipSafetyCopy) await takeSafetyCopy(db, 'pre-restore', sink);
  return importBundle(db, prepared.bundle, {
    mode: 'replace',
    bundleHash: prepared.bundleHash,
    runSource: 'safety-copy',
  });
}
