import { useLiveQuery } from 'dexie-react-hooks';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useDb } from '../../components/DbContext.tsx';
import { useToast } from '../../components/Toast.tsx';
import { clearFolderFailure } from './backup.ts';
import {
  BACKUP_FOLDER_CHANGED,
  folderState,
  notifyFolderChanged,
  requestFolderPermission,
  settingsHandleStore,
  type FolderState,
  type HandleStore,
} from './backupFolder.ts';

/**
 * The linked backup folder as the views need it: `state` is `undefined` until first checked. Permission
 * can lapse while the app is open (Chrome expires it for a tab left in the background), so it is
 * checked again when the window regains focus.
 */
export function useBackupFolder(): {
  state: FolderState | undefined;
  store: HandleStore;
  reconnect: () => Promise<void>;
} {
  const db = useDb();
  const toast = useToast();
  const { t } = useTranslation('importExport');
  const store = useMemo(() => settingsHandleStore(db), [db]);
  const [state, setState] = useState<FolderState | undefined>(undefined);
  const [checks, setChecks] = useState(0);
  // The stored link changing re-runs the check; `checks` covers the permission changing underneath it.
  const linkedName = useLiveQuery(async () => (await store.get())?.name ?? null, [store]);

  useEffect(() => {
    let cancelled = false;
    void folderState(store).then((next) => {
      if (!cancelled) setState(next);
    });
    return () => {
      cancelled = true;
    };
  }, [store, linkedName, checks]);

  useEffect(() => {
    const recheck = () => setChecks((n) => n + 1);
    window.addEventListener(BACKUP_FOLDER_CHANGED, recheck);
    window.addEventListener('focus', recheck);
    document.addEventListener('visibilitychange', recheck);
    return () => {
      window.removeEventListener(BACKUP_FOLDER_CHANGED, recheck);
      window.removeEventListener('focus', recheck);
      document.removeEventListener('visibilitychange', recheck);
    };
  }, []);

  const reconnect = useCallback(async () => {
    if (state?.status !== 'needs-permission') return;
    const granted = (await requestFolderPermission(state.handle)) === 'granted';
    // A permission failure recorded while it lapsed is over once it is granted again.
    if (granted) await clearFolderFailure(db);
    notifyFolderChanged();
    toast(
      granted
        ? t('backup.folder.reconnected', { name: state.name })
        : t('backup.folder.reconnectRefused'),
      granted ? 'success' : 'error',
    );
  }, [db, state, t, toast]);

  return { state, store, reconnect };
}
