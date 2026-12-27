import type { AppDb } from '../dexie.ts';

export async function getSetting<T>(db: AppDb, key: string, fallback: T): Promise<T> {
  const row = await db.settings.get(key);
  return row === undefined ? fallback : (row.value as T);
}

export async function setSetting(db: AppDb, key: string, value: unknown): Promise<void> {
  await db.settings.put({ key, value });
}

export async function getAllSettings(db: AppDb): Promise<Record<string, unknown>> {
  const rows = await db.settings.toArray();
  return Object.fromEntries(rows.map((r) => [r.key, r.value]));
}

export const SETTING_KEYS = {
  /** When a backup was last written (a save or a download); not proof it can be restored. */
  lastBackupAt: 'lastBackupAt',
  backupReminderDismissedAt: 'backupReminderDismissedAt',
  // Backup health: install-local, never in a bundle. Attempted, verified and checked stay separate.
  backupInstallId: 'backup.installId',
  backupLastAttemptAt: 'backup.lastAttemptAt',
  /** When a written backup was last read back and matched its checksum. */
  backupLastVerifiedAt: 'backup.lastVerifiedAt',
  backupLastContentHash: 'backup.lastContentHash',
  /** When a backup found nothing changed since the newest set and wrote nothing. */
  backupLastCheckedAt: 'backup.lastCheckedAt',
  /** `{ at, code, message }` of the last failed attempt; cleared by the next good backup. */
  backupLastError: 'backup.lastError',
  /** The folder handle chosen for backups: browser-local, so it is never exported and cannot be restored from a file. */
  backupFolder: 'backup.folder',
  /** `{ enabled, interval }` for automatic backups into that folder; absent means the defaults (on, daily). */
  backupAuto: 'backup.auto',
  persistAskedAt: 'persistAskedAt',
  newPerDay: 'study.newPerDay',
  questionMode: 'study.questionMode',
  desiredRetention: 'study.desiredRetention',
  mascot: 'appearance.mascot',
  /** The name the app greets you by (also in backups). */
  profileName: 'profile.name',
  streakSeed: 'streak.seed',
  gemsEnabled: 'gems.enabled',
  /** Set once mascot locks were first applied here, after a mascot already in use was granted. */
  mascotLocksSettled: 'gems.mascotLocksSettled',
} as const;

/**
 * Settings that outlive Delete all data. The folder link points at backups that exist outside this
 * browser, the install id is what keeps their retention and ownership consistent, and the automatic
 * backup choice is about those same backups (turning it off must not quietly undo itself).
 */
export const SETTINGS_KEPT_ON_DELETE: readonly string[] = [
  SETTING_KEYS.backupFolder,
  SETTING_KEYS.backupInstallId,
  SETTING_KEYS.backupAuto,
];
