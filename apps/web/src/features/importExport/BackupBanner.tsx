import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { Button } from '../../components/Button.tsx';
import { useDb } from '../../components/DbContext.tsx';
import { useToast } from '../../components/Toast.tsx';
import { getSetting, setSetting, SETTING_KEYS } from '../../db/repositories/settings.ts';
import { formatDateTime } from '../../lib/format.ts';
import { useTick } from '../../lib/hooks.ts';
import {
  backupErrorMessage,
  backupStatus,
  createBackup,
  describeBackupFailure,
  hasWorkWorthBackingUp,
  parseBackupErrorRecord,
  recordBackupFailure,
  type BackupErrorRecord,
} from './backup.ts';
import { notifyFolderChanged, resolveFolderSink, settingsHandleStore } from './backupFolder.ts';
import { describeCounts } from './describeCounts.ts';
import { useBackupFolder } from './useBackupFolder.ts';

export function useLastBackup(): number | null | undefined {
  const db = useDb();
  return useLiveQuery(() => getSetting<number | null>(db, SETTING_KEYS.lastBackupAt, null), [db]);
}

/** When a backup was last read back and checked; `null` if never. */
export function useLastVerifiedBackup(): number | null | undefined {
  const db = useDb();
  return useLiveQuery(
    () => getSetting<number | null>(db, SETTING_KEYS.backupLastVerifiedAt, null),
    [db],
  );
}

/** The last backup attempt that failed and has not been followed by a good one; `null` when there is none. */
export function useLastBackupFailure(): BackupErrorRecord | null | undefined {
  const db = useDb();
  return useLiveQuery(
    async () =>
      parseBackupErrorRecord(await getSetting<unknown>(db, SETTING_KEYS.backupLastError, null)),
    [db],
  );
}

/** `auto` writes to the linked folder when there is one; `manual` always uses the save dialog or a download. */
export type BackupTarget = 'auto' | 'manual';

/** Runs a backup and reports the outcome; shared by the banner and Settings. */
export function useBackupAction() {
  const db = useDb();
  const toast = useToast();
  const { t } = useTranslation('importExport');
  const [busy, setBusy] = useState(false);

  const run = async (includeMedia = false, target: BackupTarget = 'auto') => {
    if (busy) return;
    setBusy(true);
    try {
      // Resolved first: the click that started this backup is what lets the browser ask again for a lapsed permission.
      const folder =
        target === 'auto'
          ? await resolveFolderSink(settingsHandleStore(db)).catch(async (e: unknown) => {
              await recordBackupFailure(db, e);
              throw e;
            })
          : null;
      if (folder) notifyFolderChanged();
      const result = await createBackup(db, {
        includeMedia,
        ...(folder ? { sink: folder.sink } : {}),
      });
      if (result.status === 'cancelled') return;
      // Images that could not be saved leave the set incomplete: an error toast, which stays longer than the result.
      const unsaved = result.images?.missing ?? 0;
      if (unsaved > 0) toast(t('backup.imagesMissing', { count: unsaved }), 'error');
      if (result.status === 'unchanged') {
        toast(t('backup.unchanged'), 'info');
        return;
      }
      const { decks, cards } = result.counts;
      const items = describeCounts({ decks, cards, images: result.images?.inFolder ?? 0 });
      const { fileName } = result;
      toast(
        folder
          ? t('backup.doneFolder', { items, fileName, folder: folder.folderName })
          : result.status === 'downloaded'
            ? t('backup.doneDownloaded', { items, fileName })
            : t('backup.doneSaved', { items, fileName }),
        'success',
      );
    } catch (e) {
      toast(t('backup.failed', { message: backupErrorMessage(e) }), 'error');
    } finally {
      setBusy(false);
    }
  };
  return { run, busy };
}

const REMIND_AFTER_MS = 3 * 24 * 60 * 60 * 1000;

/** Reminds about missing or old backups unless temporarily snoozed on this device. */
export function BackupBanner() {
  const { t } = useTranslation('importExport');
  const db = useDb();
  const toast = useToast();
  const tick = useTick(60_000);
  const written = useLastBackup();
  const verified = useLastVerifiedBackup();
  // A verified backup is evidence; a written one is only a claim, trusted when nothing was verified.
  const last = verified === undefined || written === undefined ? undefined : (verified ?? written);
  const dismissedAt = useLiveQuery(
    () => getSetting<number | null>(db, SETTING_KEYS.backupReminderDismissedAt, null),
    [db],
  );
  const hasData = useLiveQuery(async () => (await db.decks.count()) > 0, [db]);
  // Only needed before the first backup; after that, the stale reminder applies to any data.
  const worthFirstBackup = useLiveQuery(
    () => (last === null ? hasWorkWorthBackingUp(db) : Promise.resolve(true)),
    [db, last],
  );
  const failure = useLastBackupFailure();
  const { run, busy } = useBackupAction();
  const { state: folder, reconnect } = useBackupFolder();
  const [snoozing, setSnoozing] = useState(false);
  void tick;

  const snooze = async () => {
    if (snoozing) return;
    setSnoozing(true);
    try {
      await setSetting(db, SETTING_KEYS.backupReminderDismissedAt, Date.now());
    } catch (e) {
      toast(
        t('backup.banner.remindFailed', { message: e instanceof Error ? e.message : String(e) }),
        'error',
      );
    } finally {
      setSnoozing(false);
    }
  };

  if (dismissedAt === undefined || !hasData) return null;
  const now = Date.now();
  if (
    typeof dismissedAt === 'number' &&
    Number.isFinite(dismissedAt) &&
    dismissedAt <= now &&
    now - dismissedAt < REMIND_AFTER_MS
  )
    return null;
  // A linked folder that lost its permission needs a click whatever the age of the last backup.
  const disconnected = folder?.status === 'needs-permission' ? folder : null;
  // So does a failed attempt, until a backup works; the disconnected folder is the more useful thing to say first.
  const failed = !disconnected && failure ? failure : null;
  if (!disconnected && !failed && (last === undefined || !worthFirstBackup)) return null;
  const status = last === undefined ? 'fresh' : backupStatus(last, now);
  if (!disconnected && !failed && status === 'fresh') return null;

  return (
    <aside
      aria-label={t('backup.banner.label')}
      data-testid="backup-banner"
      className="border-b border-amber-300 bg-amber-100 text-amber-950 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100"
    >
      <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-2 px-4 py-2 text-sm">
        {disconnected ? (
          <p>
            <strong>{t('backup.banner.folderDisconnected', { name: disconnected.name })}</strong>{' '}
            {t('backup.banner.folderBody')}
          </p>
        ) : failed ? (
          <p>
            <strong>{t('backup.banner.failed')}</strong> {describeBackupFailure(failed)}
          </p>
        ) : (
          <p>
            <strong>
              {status === 'never' ? t('backup.banner.never') : t('backup.banner.stale')}
            </strong>{' '}
            {status === 'stale' && last !== null && last !== undefined
              ? `(${formatDateTime(last)}) `
              : ''}
            {t('backup.banner.body')}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-2">
          {disconnected ? (
            <Button size="sm" variant="primary" onClick={() => void reconnect()}>
              {t('backup.banner.reconnect')}
            </Button>
          ) : (
            <Button size="sm" variant="primary" disabled={busy} onClick={() => void run()}>
              {failed ? t('backup.banner.tryAgain') : t('backup.banner.backUpNow')}
            </Button>
          )}
          <Button size="sm" disabled={snoozing} onClick={() => void snooze()}>
            {t('backup.banner.remindLater')}
          </Button>
          <Link to="/settings" className="self-center py-1 underline pointer-coarse:py-3">
            {t('backup.banner.options')}
          </Link>
        </div>
      </div>
    </aside>
  );
}
