import { useTranslation } from 'react-i18next';
import { Button } from '../../components/Button.tsx';
import { useDb } from '../../components/DbContext.tsx';
import { useToast } from '../../components/Toast.tsx';
import { backupErrorMessage, clearFolderFailure } from './backup.ts';
import { linkFolder, notifyFolderChanged, unlinkFolder } from './backupFolder.ts';
import { AutoBackupSettings } from './AutoBackupSettings.tsx';
import type { BackupTarget } from './BackupBanner.tsx';
import { useBackupFolder } from './useBackupFolder.ts';

/** Settings: pick the folder backups are written into, and see whether it is connected. */
export function BackupFolderCard({
  run,
  busy,
}: {
  run: (includeMedia?: boolean, target?: BackupTarget) => Promise<void>;
  busy: boolean;
}) {
  const { t } = useTranslation('importExport');
  const toast = useToast();
  const db = useDb();
  const { state, store, reconnect } = useBackupFolder();

  const choose = async () => {
    try {
      // First thing in the click handler: the browser's picker needs the click's user activation.
      const handle = await linkFolder(store);
      if (!handle) return;
      // Whatever went wrong with the folder before was about the old one.
      await clearFolderFailure(db);
      notifyFolderChanged();
      toast(t('backup.folder.linked', { name: handle.name }), 'success');
    } catch (e) {
      toast(t('backup.folder.linkFailed', { message: backupErrorMessage(e) }), 'error');
    }
  };

  const unlink = async () => {
    await unlinkFolder(store);
    notifyFolderChanged();
    toast(t('backup.folder.unlinked'), 'success');
  };

  if (!state) return null;
  return (
    <div
      className="space-y-2 border-t border-slate-200 pt-3 dark:border-slate-800"
      data-testid="backup-folder"
    >
      <h3 className="font-semibold">{t('backup.folder.title')}</h3>
      {state.status === 'unsupported' ? (
        <>
          <p
            className="text-sm text-slate-500 dark:text-slate-400"
            data-testid="backup-folder-unsupported"
          >
            {t('backup.folder.unsupported')}
          </p>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            {t('backup.auto.needsFolder')}
          </p>
        </>
      ) : (
        <>
          <p className="text-sm" data-testid="backup-folder-status">
            {state.status === 'unlinked'
              ? t('backup.folder.none')
              : state.status === 'ready'
                ? t('backup.folder.ready', { name: state.name })
                : t('backup.folder.needsPermission', { name: state.name })}
          </p>
          <div className="flex flex-wrap gap-2">
            {state.status === 'ready' && (
              <Button variant="primary" disabled={busy} onClick={() => void run()}>
                {busy ? t('backup.folder.backingUp') : t('backup.folder.backUpNow')}
              </Button>
            )}
            {state.status === 'needs-permission' && (
              <Button variant="primary" onClick={() => void reconnect()}>
                {t('backup.folder.reconnect')}
              </Button>
            )}
            <Button onClick={() => void choose()}>
              {state.status === 'unlinked' ? t('backup.folder.choose') : t('backup.folder.change')}
            </Button>
            {state.status !== 'unlinked' && (
              <Button onClick={() => void unlink()}>{t('backup.folder.unlink')}</Button>
            )}
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">{t('backup.folder.help')}</p>
          {state.status === 'unlinked' ? (
            <p
              className="text-sm text-slate-500 dark:text-slate-400"
              data-testid="auto-backup-needs-folder"
            >
              {t('backup.auto.needsFolder')}
            </p>
          ) : (
            <AutoBackupSettings paused={state.status === 'needs-permission'} />
          )}
        </>
      )}
    </div>
  );
}
