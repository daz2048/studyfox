import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../../components/Button.tsx';
import { useDb } from '../../components/DbContext.tsx';
import { ConfirmDialog } from '../../components/Dialog.tsx';
import { useToast } from '../../components/Toast.tsx';
import { formatDateTime } from '../../lib/format.ts';
import type { StoredBackupSet } from './backup.ts';
import {
  listSafetyCopies,
  restoreSafetyCopy,
  SAFETY_COPIES_CHANGED,
  SafetyCopyError,
  safetyErrorMessage,
  safetySink,
} from './safetyCopies.ts';

/** Settings list of the copies taken before a restore or "Delete all data", each with an undo. */
export function SafetyCopies() {
  const { t } = useTranslation('importExport');
  const db = useDb();
  const toast = useToast();
  const [sink] = useState(safetySink);
  const [copies, setCopies] = useState<StoredBackupSet[] | null>(null);
  const [target, setTarget] = useState<StoredBackupSet | null>(null);
  const [failure, setFailure] = useState<{ message: string; canSkip: boolean } | null>(null);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    if (!sink) return;
    try {
      setCopies(await listSafetyCopies(sink));
    } catch {
      setCopies([]);
    }
  }, [sink]);

  useEffect(() => {
    void refresh();
    window.addEventListener(SAFETY_COPIES_CHANGED, refresh);
    return () => window.removeEventListener(SAFETY_COPIES_CHANGED, refresh);
  }, [refresh]);

  const close = () => {
    setTarget(null);
    setFailure(null);
  };

  const restore = async (skipSafetyCopy: boolean) => {
    if (!target || busy) return;
    setBusy(true);
    try {
      const { counts } = await restoreSafetyCopy(db, target, sink, { skipSafetyCopy });
      toast(
        t('safety.restored', {
          decks: t('counts.deck', { count: counts.decks.added }),
          cards: t('counts.card', { count: counts.cards.added }),
        }),
        'success',
      );
      close();
      await refresh();
    } catch (e) {
      setFailure(
        e instanceof SafetyCopyError
          ? { message: safetyErrorMessage(e), canSkip: e.code !== 'unreadable' }
          : {
              message: t('safety.errors.failed', {
                detail: e instanceof Error ? e.message : String(e),
              }),
              canSkip: false,
            },
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-2 border-t border-slate-200 pt-3 dark:border-slate-800">
      <h3 className="font-semibold">{t('safety.title')}</h3>
      <p className="text-sm">{t('safety.help')}</p>
      {!sink ? (
        <p className="text-sm text-slate-500 dark:text-slate-400" data-testid="safety-unavailable">
          {t('safety.errors.unavailable')}
        </p>
      ) : copies && copies.length > 0 ? (
        <ul className="space-y-1 text-sm" data-testid="safety-copies">
          {copies.map((copy) => (
            <li key={copy.manifestName} className="flex flex-wrap items-center gap-2">
              <span>
                {t(
                  copy.manifest.reason === 'pre-delete'
                    ? 'safety.itemDelete'
                    : 'safety.itemRestore',
                  {
                    when: formatDateTime(copy.manifest.createdAt),
                    decks: t('counts.deck', { count: copy.manifest.counts.decks }),
                    cards: t('counts.card', { count: copy.manifest.counts.cards }),
                  },
                )}
              </span>
              <Button onClick={() => setTarget(copy)}>{t('safety.restore')}</Button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-slate-500 dark:text-slate-400" data-testid="safety-empty">
          {t('safety.none')}
        </p>
      )}
      {target && (
        <ConfirmDialog
          danger
          title={t('safety.confirmTitle')}
          confirmLabel={failure?.canSkip ? t('safety.restoreAnyway') : t('safety.restore')}
          onConfirm={() => restore(failure?.canSkip === true)}
          onClose={close}
        >
          <p>{t('safety.confirmBody', { when: formatDateTime(target.manifest.createdAt) })}</p>
          {failure && (
            <p role="alert" className="mt-2 text-red-600 dark:text-red-400">
              {failure.message}
            </p>
          )}
        </ConfirmDialog>
      )}
    </div>
  );
}
