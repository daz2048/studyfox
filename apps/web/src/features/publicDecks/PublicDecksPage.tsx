import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../../components/Button.tsx';
import { useDb } from '../../components/DbContext.tsx';
import { Badge } from '../../components/Field.tsx';
import { useToast } from '../../components/Toast.tsx';
import { formatDateTime } from '../../lib/format.ts';
import { ImportDialog } from '../importExport/ImportDialog.tsx';
import { PUBLIC_DECKS, type PublicDeckEntry } from './catalog.ts';

type CatalogStatus = 'available' | 'imported' | 'update';

interface SelectedDeck {
  entry: PublicDeckEntry;
  bundle: unknown;
}

async function catalogStatus(
  db: ReturnType<typeof useDb>,
  entry: PublicDeckEntry,
): Promise<CatalogStatus> {
  const [folder, deck] = await Promise.all([
    db.folders.filter((row) => row.origin?.gizmoId === entry.gizmoId).first(),
    db.decks.where('origin.gizmoId').equals(entry.gizmoId).first(),
  ]);
  const scrapedAt = Math.max(folder?.origin?.scrapedAt ?? 0, deck?.origin?.scrapedAt ?? 0);
  if (scrapedAt === 0) return 'available';
  return scrapedAt >= entry.scrapedAt ? 'imported' : 'update';
}

export function PublicDecksContent({
  entries = PUBLIC_DECKS,
}: {
  entries?: readonly PublicDeckEntry[];
}) {
  const { t } = useTranslation('publicDecks');
  const db = useDb();
  const toast = useToast();
  const [loading, setLoading] = useState<string | null>(null);
  const [selected, setSelected] = useState<SelectedDeck | null>(null);
  const statuses = useLiveQuery(
    async () =>
      Promise.all(
        entries.map(async (entry): Promise<readonly [string, CatalogStatus]> => [
          entry.gizmoId,
          await catalogStatus(db, entry),
        ]),
      ),
    [db, entries],
  );
  const byId = new Map(statuses ?? []);
  const lastSyncedAt = entries.reduce((latest, entry) => Math.max(latest, entry.scrapedAt), 0);

  const openImport = async (entry: PublicDeckEntry) => {
    setLoading(entry.gizmoId);
    try {
      setSelected({ entry, bundle: await entry.load() });
    } catch (error) {
      toast(
        t('openFailed', {
          title: entry.title,
          message: error instanceof Error ? error.message : String(error),
        }),
        'error',
      );
    } finally {
      setLoading(null);
    }
  };

  return (
    <>
      <header className="mb-6">
        <h1 className="text-2xl font-semibold">{t('title')}</h1>
        <p className="mt-1 max-w-2xl text-sm text-slate-600 dark:text-slate-400">{t('intro')}</p>
        {lastSyncedAt > 0 && (
          <p
            className="mt-3 inline-flex rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-sm font-medium text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-200"
            data-testid="public-decks-last-sync"
          >
            {t('lastSynced', { when: formatDateTime(lastSyncedAt) })}
          </p>
        )}
      </header>

      <section aria-label={t('listLabel')} className="grid gap-4 md:grid-cols-2">
        {entries.map((entry) => {
          const status = byId.get(entry.gizmoId) ?? 'available';
          return (
            <article
              key={entry.gizmoId}
              data-testid="public-deck"
              className="flex min-h-40 flex-col rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900"
            >
              <div className="flex items-start justify-between gap-3">
                <h2 className="text-lg font-semibold">{entry.title}</h2>
                {status !== 'available' && (
                  <Badge tone={status === 'update' ? 'due' : undefined}>
                    {status === 'update' ? t('status.update') : t('status.imported')}
                  </Badge>
                )}
              </div>
              <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
                {t('cardLine', { count: entry.cardCount, snapshotId: entry.snapshotId })}
              </p>
              {entry.mediaCount !== undefined && entry.mediaCount > 0 && (
                <p className="mt-1 text-xs text-slate-500">
                  {t('includesImages', { count: entry.mediaCount })}
                </p>
              )}
              <div className="mt-auto pt-4">
                <Button
                  variant={status === 'update' ? 'primary' : undefined}
                  disabled={loading !== null}
                  onClick={() => void openImport(entry)}
                >
                  {loading === entry.gizmoId ? t('action.preparing') : t(`action.${status}`)}
                  <span className="sr-only"> {entry.title}</span>
                </Button>
              </div>
            </article>
          );
        })}
      </section>

      {selected && (
        <ImportDialog
          bundle={selected.bundle}
          sourceName={`${selected.entry.title} · ${selected.entry.snapshotId}`}
          purpose="import"
          catalog
          onClose={() => setSelected(null)}
        />
      )}
    </>
  );
}

export function PublicDecksPage() {
  return <PublicDecksContent />;
}
