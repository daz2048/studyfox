import Dexie, { RangeSet, type ObservabilitySet } from 'dexie';
import type { AppDb } from '../../db/dexie.ts';
import { getSetting, setSetting, SETTING_KEYS } from '../../db/repositories/settings.ts';
import { STUDY_SESSION_ENDED } from '../../lib/appEvents.ts';
import {
  createBackup,
  hasContent,
  listBackupSets,
  recordBackupFailure,
  type BackupResult,
} from './backup.ts';
import {
  BACKUP_FOLDER_CHANGED,
  BackupFolderError,
  folderSink,
  folderState,
  notifyFolderChanged,
  settingsHandleStore,
} from './backupFolder.ts';
import type { BackupSink } from './backupSinks.ts';

export const AUTO_INTERVALS = ['hour', 'day', 'week'] as const;
export type AutoInterval = (typeof AUTO_INTERVALS)[number];

export const AUTO_INTERVAL_MS: Readonly<Record<AutoInterval, number>> = {
  hour: 3_600_000,
  day: 86_400_000,
  week: 604_800_000,
};

/** Whether Studyfox backs up by itself, and the most often it does so while you work (a study session adds one more). */
export interface AutoBackupSetting {
  enabled: boolean;
  interval: AutoInterval;
}

export const DEFAULT_AUTO_BACKUP: AutoBackupSetting = { enabled: true, interval: 'day' };

const BACKED_UP_SETTING_KEYS = [
  SETTING_KEYS.newPerDay,
  SETTING_KEYS.questionMode,
  SETTING_KEYS.desiredRetention,
  SETTING_KEYS.mascot,
  SETTING_KEYS.profileName,
] as const;

/** The first check after the app opens waits, so the first screen is never competing with a backup. */
export const AUTO_START_DELAY_MS = 3_000;
/** While the tab is visible, a check runs this often; most find nothing to do. */
export const AUTO_TICK_MS = 15 * 60_000;
/** After a study session ends, the backup waits this long, so "Study more" does not back up halfway through. */
export const AUTO_SESSION_DELAY_MS = 20_000;
/** Backups that follow study sessions come at least this far apart. */
export const AUTO_SESSION_GAP_MS = 5 * 60_000;
/** How long to wait after the 1st, 2nd and 3rd failure in a row; the 4th failure stops automatic tries. */
export const AUTO_RETRY_DELAYS_MS: readonly number[] = [60_000, 5 * 60_000, 30 * 60_000];

export function normaliseAutoBackupSetting(value: unknown): AutoBackupSetting {
  const { enabled, interval } =
    typeof value === 'object' && value !== null ? (value as Partial<AutoBackupSetting>) : {};
  return {
    enabled: typeof enabled === 'boolean' ? enabled : DEFAULT_AUTO_BACKUP.enabled,
    interval: AUTO_INTERVALS.includes(interval as AutoInterval)
      ? (interval as AutoInterval)
      : DEFAULT_AUTO_BACKUP.interval,
  };
}

export async function loadAutoBackupSetting(db: AppDb): Promise<AutoBackupSetting> {
  return normaliseAutoBackupSetting(await getSetting<unknown>(db, SETTING_KEYS.backupAuto, null));
}

export const saveAutoBackupSetting = (db: AppDb, setting: AutoBackupSetting): Promise<void> =>
  setSetting(db, SETTING_KEYS.backupAuto, setting);

/**
 * True when `elapsedMs` has reached `intervalMs`. A newest set dated more than one interval in the future (the
 * clock was set back) also counts, so a wrong clock cannot silence automatic backups for good.
 */
export function intervalElapsed(elapsedMs: number, intervalMs: number): boolean {
  return elapsedMs >= intervalMs || -elapsedMs >= intervalMs;
}

/** The linked folder as automatic backups may use it: never asking for anything. */
export type AutoFolder =
  | { status: 'ready'; sink: BackupSink }
  | { status: 'needs-permission' | 'unlinked' | 'unsupported' };

/** What the controller needs from the outside; tests replace it. */
export interface AutoBackupEnv {
  now(): number;
  folder(): Promise<AutoFolder>;
  /** A write found the folder's permission gone: tell every view to read it again. */
  permissionLost(): void;
}

export function browserEnv(db: AppDb): AutoBackupEnv {
  const store = settingsHandleStore(db);
  return {
    now: () => Date.now(),
    folder: async () => {
      const state = await folderState(store);
      return state.status === 'ready'
        ? { status: 'ready', sink: folderSink(state.handle) }
        : { status: state.status };
    },
    permissionLost: notifyFolderChanged,
  };
}

export type AutoTrigger = 'start' | 'timer' | 'hidden' | 'retry' | 'session';

export type AutoOutcome =
  | 'off'
  | 'unavailable'
  | 'needs-permission'
  | 'empty'
  | 'waiting'
  | 'stopped'
  | 'not-due'
  | 'saved'
  | 'unchanged'
  | 'failed';

export interface AutoResult {
  outcome: AutoOutcome;
  backup?: BackupResult;
  error?: unknown;
  /** After a failure: how long until the next try, or `null` when automatic tries have stopped. */
  retryInMs?: number | null;
}

export interface AutoBackup {
  /** Checks whether a backup is due and makes it; one pass at a time, in the order asked. Never rejects. */
  run(trigger: AutoTrigger): Promise<AutoResult>;
  /** A content table changed, here or in another tab. */
  changed(): void;
  /** The folder link or its permission changed: re-check the destination and forget the old failure state. */
  folderChanged(): void;
}

/**
 * Decides when to back up and does it. Nothing runs while the app is closed. A pass:
 *  - does nothing when automatic backups are off, there is no folder that can be written right now (it never
 *    asks for permission), or the library is empty (an empty set must never become the newest backup);
 *  - waits for the backoff after a failure, and stops after the third retry fails;
 *  - makes a backup only when something changed here since the last confirmed one (or nothing is known yet) and
 *    this installation's newest set in the folder, or the last "nothing changed" check, is at least one interval
 *    old; a finished study session needs no interval, only five minutes since the last backup.
 * `createBackup` stays the final judge: unchanged data writes no file and only moves "last checked".
 */
export function createAutoBackup(db: AppDb, env: AutoBackupEnv = browserEnv(db)): AutoBackup {
  // Unknown counts as changed: the first check after opening the app lets the content hash decide.
  let dirty = true;
  let generation = 0;
  let failures = 0;
  let retryAt = 0;
  let nextDueAt = 0;
  let seenInterval: AutoInterval | null = null;
  let lastAttemptAt = Number.NEGATIVE_INFINITY;
  let ignoreCheckedReference = false;
  let chain: Promise<unknown> = Promise.resolve();

  async function fail(error: unknown, now: number, record: boolean): Promise<AutoResult> {
    // A backup that was started records its own failure; one that failed before starting needs recording here.
    if (record) await recordBackupFailure(db, error, now);
    if (error instanceof BackupFolderError && error.code === 'permission') {
      env.permissionLost();
      return { outcome: 'needs-permission', error };
    }
    failures += 1;
    const delay = AUTO_RETRY_DELAYS_MS[failures - 1] ?? null;
    retryAt = delay === null ? Number.POSITIVE_INFINITY : now + delay;
    return { outcome: 'failed', error, retryInMs: delay };
  }

  async function pass(trigger: AutoTrigger): Promise<AutoResult> {
    const now = env.now();
    const setting = await loadAutoBackupSetting(db);
    if (!setting.enabled) return { outcome: 'off' };
    // A new interval makes the remembered next check wrong in either direction.
    if (setting.interval !== seenInterval) {
      seenInterval = setting.interval;
      nextDueAt = 0;
    }
    const folder = await env.folder();
    if (folder.status === 'needs-permission') return { outcome: 'needs-permission' };
    if (folder.status !== 'ready') return { outcome: 'unavailable' };

    // A backup that worked elsewhere (a manual one, or another tab) cleared the stored error: start over.
    if (
      failures > 0 &&
      (await getSetting<unknown>(db, SETTING_KEYS.backupLastError, null)) === null
    ) {
      failures = 0;
      retryAt = 0;
    }
    if (failures > AUTO_RETRY_DELAYS_MS.length) return { outcome: 'stopped' };
    if (now < retryAt) return { outcome: 'waiting' };
    if (!dirty) return { outcome: 'not-due' };
    if (trigger !== 'session' && now < nextDueAt) return { outcome: 'not-due' };

    const interval = AUTO_INTERVAL_MS[setting.interval];
    let reference: number | null;
    try {
      if (!(await hasContent(db))) return { outcome: 'empty' };
      const [sets, installId, checked] = await Promise.all([
        listBackupSets(folder.sink),
        getSetting<unknown>(db, SETTING_KEYS.backupInstallId, null),
        getSetting<number | null>(db, SETTING_KEYS.backupLastCheckedAt, null),
      ]);
      const newest =
        typeof installId === 'string'
          ? (sets.find((set) => set.manifest.installId === installId)?.manifest.verified.at ?? null)
          : null;
      reference =
        newest === null || ignoreCheckedReference ? newest : Math.max(newest, checked ?? newest);
      ignoreCheckedReference = false;
    } catch (e) {
      return fail(e, now, true);
    }
    const due =
      reference === null ||
      (trigger === 'session'
        ? intervalElapsed(now - Math.max(reference, lastAttemptAt), AUTO_SESSION_GAP_MS)
        : intervalElapsed(now - reference, interval));
    if (!due) {
      if (trigger !== 'session' && reference !== null) nextDueAt = reference + interval;
      return { outcome: 'not-due' };
    }

    lastAttemptAt = now;
    const startedAt = generation;
    try {
      const backup = await createBackup(db, { sink: folder.sink, reason: 'auto', now });
      failures = 0;
      retryAt = 0;
      nextDueAt = 0;
      // Anything written while the backup was running is not in it, so the data stays changed.
      if (generation === startedAt) dirty = false;
      return { outcome: backup.status === 'unchanged' ? 'unchanged' : 'saved', backup };
    } catch (e) {
      return fail(e, now, false);
    }
  }

  return {
    run(trigger) {
      const result = chain
        .then(() => pass(trigger))
        .catch((e: unknown) => fail(e, env.now(), true));
      chain = result;
      return result;
    },
    changed() {
      dirty = true;
      generation += 1;
    },
    folderChanged() {
      failures = 0;
      retryAt = 0;
      nextDueAt = 0;
      dirty = true;
      ignoreCheckedReference = true;
      generation += 1;
    },
  };
}

/**
 * Calls `onChange` whenever a table a backup contains is written, in this tab or another. The saved settings that
 * enter a bundle also count; install-local backup progress and import history do not.
 */
export function watchContentChanges(db: AppDb, onChange: () => void): () => void {
  const prefix = `idb://${db.name}/`;
  const tables = new Set(db.contentTables.map((table) => table.name));
  const settingsPart = `idb://${db.name}/${db.settings.name}/`;
  const listener = (parts: ObservabilitySet) => {
    const contentTouched = Object.keys(parts).some(
      (part) =>
        part.startsWith(prefix) && tables.has(part.slice(prefix.length).split('/')[0] ?? ''),
    );
    const changedSettings = parts[settingsPart];
    const exportedSettingTouched =
      changedSettings !== undefined &&
      BACKED_UP_SETTING_KEYS.some((key) => RangeSet(changedSettings).hasKey(key));
    if (contentTouched || exportedSettingTouched) onChange();
  };
  Dexie.on.storagemutated.subscribe(listener);
  return () => Dexie.on.storagemutated.unsubscribe(listener);
}

/** Cross-tab setting mutations do not emit a window event, so watch the folder's exact primary key. */
export function watchBackupFolderChanges(db: AppDb, onChange: () => void): () => void {
  const part = `idb://${db.name}/${db.settings.name}/`;
  const listener = (parts: ObservabilitySet) => {
    const changed = parts[part];
    if (changed && RangeSet(changed).hasKey(SETTING_KEYS.backupFolder)) onChange();
  };
  Dexie.on.storagemutated.subscribe(listener);
  return () => Dexie.on.storagemutated.unsubscribe(listener);
}

/** The timers the wiring uses; tests pass their own to move time by hand. */
export interface Scheduler {
  setTimeout(run: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
  setInterval(run: () => void, ms: number): unknown;
  clearInterval(handle: unknown): void;
}

const browserScheduler: Scheduler = {
  setTimeout: (run, ms) => globalThis.setTimeout(run, ms),
  clearTimeout: (handle) => globalThis.clearTimeout(handle as number),
  setInterval: (run, ms) => globalThis.setInterval(run, ms),
  clearInterval: (handle) => globalThis.clearInterval(handle as number),
};

/**
 * Starts automatic backups for this tab and returns the function that stops them. Triggers: shortly after the app
 * opens; every 15 minutes while the tab is visible; when a study session ends (after a short wait, or at once if the
 * tab is hidden first); when the tab is hidden; and a retry after a failure. Two tabs may both ask: backups run one
 * at a time and the second finds nothing changed.
 */
export function startAutoBackup(
  db: AppDb,
  options: { env?: AutoBackupEnv; scheduler?: Scheduler } = {},
): () => void {
  const clock = options.scheduler ?? browserScheduler;
  const auto = createAutoBackup(db, options.env);
  let stopped = false;
  let retryTimer: unknown = null;
  let sessionTimer: unknown = null;

  const go = (trigger: AutoTrigger) => {
    void auto.run(trigger).then((result) => {
      if (stopped || result.outcome !== 'failed' || typeof result.retryInMs !== 'number') return;
      if (retryTimer !== null) clock.clearTimeout(retryTimer);
      retryTimer = clock.setTimeout(() => {
        retryTimer = null;
        go('retry');
      }, result.retryInMs);
    });
  };

  const startTimer = clock.setTimeout(() => go('start'), AUTO_START_DELAY_MS);
  const tick = clock.setInterval(() => {
    if (document.visibilityState === 'visible') go('timer');
  }, AUTO_TICK_MS);

  const onVisibility = () => {
    if (document.visibilityState !== 'hidden') return;
    if (sessionTimer !== null) {
      clock.clearTimeout(sessionTimer);
      sessionTimer = null;
      go('session');
    } else {
      go('hidden');
    }
  };
  const onSessionEnded = () => {
    if (sessionTimer !== null) clock.clearTimeout(sessionTimer);
    sessionTimer = clock.setTimeout(() => {
      sessionTimer = null;
      go('session');
    }, AUTO_SESSION_DELAY_MS);
  };
  const onFolderChanged = () => auto.folderChanged();

  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener(STUDY_SESSION_ENDED, onSessionEnded);
  window.addEventListener(BACKUP_FOLDER_CHANGED, onFolderChanged);
  const stopWatching = watchContentChanges(db, () => auto.changed());
  const stopWatchingFolder = watchBackupFolderChanges(db, () => auto.folderChanged());

  return () => {
    stopped = true;
    clock.clearTimeout(startTimer);
    clock.clearInterval(tick);
    if (retryTimer !== null) clock.clearTimeout(retryTimer);
    if (sessionTimer !== null) clock.clearTimeout(sessionTimer);
    document.removeEventListener('visibilitychange', onVisibility);
    window.removeEventListener(STUDY_SESSION_ENDED, onSessionEnded);
    window.removeEventListener(BACKUP_FOLDER_CHANGED, onFolderChanged);
    stopWatching();
    stopWatchingFolder();
  };
}
