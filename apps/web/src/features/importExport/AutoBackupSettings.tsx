import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useDb } from '../../components/DbContext.tsx';
import { CheckboxField, SelectField } from '../../components/Field.tsx';
import { useToast } from '../../components/Toast.tsx';
import {
  AUTO_INTERVALS,
  loadAutoBackupSetting,
  saveAutoBackupSetting,
  type AutoBackupSetting,
} from './autoBackup.ts';

/** Backup folder card: whether Studyfox backs up by itself, and the most often it does so while you work. */
export function AutoBackupSettings({ paused }: { paused: boolean }) {
  const { t } = useTranslation('importExport');
  const db = useDb();
  const toast = useToast();
  const stored = useLiveQuery(() => loadAutoBackupSetting(db), [db]);
  // A change shows at once and is kept until the stored value catches up, so the controls never snap back.
  const [pending, setPending] = useState<AutoBackupSetting | null>(null);
  useEffect(() => {
    if (pending && stored?.enabled === pending.enabled && stored.interval === pending.interval) {
      setPending(null);
    }
  }, [stored, pending]);
  const setting = pending ?? stored;
  if (!setting) return null;

  const save = async (next: AutoBackupSetting) => {
    setPending(next);
    try {
      await saveAutoBackupSetting(db, next);
    } catch (e) {
      setPending(null);
      toast(
        t('backup.auto.saveFailed', { message: e instanceof Error ? e.message : String(e) }),
        'error',
      );
    }
  };

  return (
    <div className="space-y-2" data-testid="auto-backup">
      <CheckboxField
        label={t('backup.auto.enable')}
        hint={t('backup.auto.enableHint')}
        checked={setting.enabled}
        onChange={(e) => void save({ ...setting, enabled: e.target.checked })}
      />
      {setting.enabled && (
        <SelectField
          label={t('backup.auto.interval')}
          value={setting.interval}
          onChange={(e) =>
            void save({ ...setting, interval: e.target.value as AutoBackupSetting['interval'] })
          }
        >
          {AUTO_INTERVALS.map((interval) => (
            <option key={interval} value={interval}>
              {t(`backup.auto.intervals.${interval}`)}
            </option>
          ))}
        </SelectField>
      )}
      {setting.enabled && paused && (
        <p className="text-sm text-amber-700 dark:text-amber-300" data-testid="auto-backup-paused">
          {t('backup.auto.paused')}
        </p>
      )}
    </div>
  );
}
