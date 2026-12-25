import { useEffect, useState, type ReactNode } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { Button } from '../../components/Button.tsx';
import { useDb } from '../../components/DbContext.tsx';
import { Dialog } from '../../components/Dialog.tsx';
import { CheckboxField } from '../../components/Field.tsx';
import { useToast } from '../../components/Toast.tsx';
import type { ImportCounts } from '../../db/types.ts';
import { i18n } from '../../i18n/index.ts';
import { backupErrorMessage } from './backup.ts';
import { describeCounts } from './describeCounts.ts';
import {
  describeImageLoad,
  imageLoadFellShort,
  loadImagesFromLinkedFolder,
  type LinkedImages,
} from './restoreImages.ts';
import { SafetyCopyError, safetyErrorMessage, takeSafetyCopy } from './safetyCopies.ts';
import {
  hasStudySettings,
  importBundle,
  previewImport,
  readBundleFile,
  validateBundle,
  type ImportMode,
  type ImportPreview,
  type NotRestored,
  type PreparedBundle,
} from './importBundle.ts';

export type ImportPurpose = 'import' | 'restore';

type ImportSource =
  | { file: File; bundle?: never; prepared?: never; sourceName?: never }
  | { file?: never; bundle: unknown; prepared?: never; sourceName: string }
  | { file?: never; bundle?: never; prepared: PreparedBundle | null; sourceName: string };

const ROWS = [
  'folders',
  'decks',
  'cards',
  'schedule',
  'reviewLogs',
  'media',
] as const satisfies readonly (keyof ImportCounts)[];

export function CountsTable({ counts }: { counts: ImportCounts }) {
  const { t } = useTranslation('importExport');
  return (
    <table className="w-full text-sm" data-testid="import-counts">
      <thead>
        <tr className="text-left text-xs text-slate-500">
          <th className="py-1 font-medium">{t('table.item')}</th>
          <th className="py-1 text-right font-medium">{t('table.new')}</th>
          <th className="py-1 text-right font-medium">{t('table.updated')}</th>
          <th className="py-1 text-right font-medium">{t('table.unchanged')}</th>
        </tr>
      </thead>
      <tbody>
        {ROWS.map((key) => (
          <tr key={key} className="border-t border-slate-200 dark:border-slate-800">
            <th scope="row" className="py-1 text-left font-normal">
              {t(`table.rows.${key}`)}
            </th>
            <td className="py-1 text-right">{counts[key].added}</td>
            <td className="py-1 text-right">{counts[key].updated}</td>
            <td className="py-1 text-right">{counts[key].skipped}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Validates a chosen file, previews what would change, and runs the import or restore on confirmation. */
export function ImportDialog({
  purpose,
  onClose,
  catalog = false,
  title: titleOverride,
  runSource,
  options,
  ...source
}: {
  purpose: ImportPurpose;
  onClose: () => void;
  catalog?: boolean;
  /** Replaces the default heading, for formats other than a bundle. */
  title?: string;
  /** Recorded as the import run's source instead of the bundle's own. */
  runSource?: string;
  /** Format-specific controls shown above the import choices. */
  options?: ReactNode;
} & ImportSource) {
  const { t } = useTranslation('importExport');
  const db = useDb();
  const toast = useToast();
  const [prepared, setPrepared] = useState<PreparedBundle | null>(null);
  const [mode, setMode] = useState<ImportMode>(purpose === 'restore' ? 'replace' : 'merge');
  const [overwrite, setOverwrite] = useState(false);
  const [restoreDeleted, setRestoreDeleted] = useState(false);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  // What the file holds that was deleted here, as counted while those items are being left out.
  const [deletedInFile, setDeletedInFile] = useState<NotRestored>({ decks: 0, cards: 0 });
  const [busy, setBusy] = useState(false);
  // Counts up while images are read back from the linked backup folder after a replace.
  const [imageProgress, setImageProgress] = useState<{ done: number; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Set when the safety copy before a replace could not be made; the next click goes on without one.
  const [safetyProblem, setSafetyProblem] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    if (source.prepared !== undefined) {
      setPrepared(source.prepared);
      return;
    }
    if (source.bundle !== undefined) {
      setPrepared(validateBundle(source.bundle));
      return () => {
        cancelled = true;
      };
    }
    const file = source.file;
    if (!file) {
      setPrepared({ ok: false, errors: [i18n.t('importExport:errors.noFile')] });
      return;
    }
    void readBundleFile(file).then((result) => !cancelled && setPrepared(result));
    return () => {
      cancelled = true;
    };
  }, [source.bundle, source.file, source.prepared]);

  useEffect(() => {
    if (!prepared?.ok) return;
    let cancelled = false;
    void previewImport(db, prepared.bundle, { mode, overwrite, restoreDeleted }).then((p) => {
      if (cancelled) return;
      setPreview(p);
      if (!restoreDeleted) setDeletedInFile(p.notRestored);
    });
    return () => {
      cancelled = true;
    };
  }, [db, prepared, mode, overwrite, restoreDeleted]);

  const run = async (skipSafetyCopy = false) => {
    if (!prepared?.ok || busy) return;
    setBusy(true);
    setError(null);
    try {
      if (mode === 'replace' && !skipSafetyCopy) {
        try {
          await takeSafetyCopy(db, 'pre-restore');
        } catch (e) {
          if (!(e instanceof SafetyCopyError)) throw e;
          setSafetyProblem(safetyErrorMessage(e));
          return;
        }
      }
      const result = await importBundle(db, prepared.bundle, {
        mode,
        overwrite,
        restoreDeleted: mode === 'merge' && restoreDeleted,
        bundleHash: prepared.bundleHash,
        ...(runSource ? { runSource } : {}),
      });
      // A replace leaves the images the file lists without bytes unless they are still stored here; the
      // linked folder holds them. The restore itself has worked, so a problem here is reported, not thrown.
      let images: LinkedImages | null = null;
      let imagesProblem: string | null = null;
      if (mode === 'replace') {
        try {
          images = await loadImagesFromLinkedFolder(db, {
            onProgress: (done, total) => setImageProgress({ done, total }),
          });
        } catch (e) {
          imagesProblem = backupErrorMessage(e);
        }
      }
      const c = result.counts;
      const leftOut = result.notRestored.cards + result.notRestored.decks;
      const message =
        mode === 'replace'
          ? t(result.settingsRestored ? 'toast.restoredWithSettings' : 'toast.restored', {
              decks: t('counts.deck', { count: c.decks.added }),
              cards: t('counts.card', { count: c.cards.added }),
            })
          : leftOut
            ? t('toast.importedLeftOut', {
                count: leftOut,
                added: c.cards.added,
                updated: c.cards.updated,
                skipped: c.cards.skipped,
              })
            : t('toast.imported', {
                added: c.cards.added,
                updated: c.cards.updated,
                skipped: c.cards.skipped,
              });
      const warnings = result.warnings.length;
      toast(warnings ? t('toast.withWarnings', { message, count: warnings }) : message, 'success');
      if (images)
        toast(describeImageLoad(images), imageLoadFellShort(images) ? 'error' : 'success');
      if (imagesProblem)
        toast(i18n.t('settings:import.loadFailed', { error: imagesProblem }), 'error');
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
      setImageProgress(null);
    }
  };

  const title =
    titleOverride ??
    (purpose === 'restore'
      ? t('dialog.title.restore')
      : catalog
        ? t('dialog.title.catalog')
        : t('dialog.title.bundle'));
  const ok = prepared?.ok === true;
  const sourceName = source.sourceName ?? source.file?.name ?? t('dialog.defaultSourceName');

  return (
    <Dialog
      wide
      title={title}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose} data-autofocus>
            {t('dialog.cancel')}
          </Button>
          <Button
            variant={mode === 'replace' ? 'danger' : 'primary'}
            disabled={!ok || busy || preview === null}
            onClick={() => void run(mode === 'replace' && safetyProblem !== null)}
          >
            {busy
              ? imageProgress
                ? t('dialog.loadingImages', imageProgress)
                : t('dialog.working')
              : mode === 'replace'
                ? t(
                    safetyProblem === null
                      ? 'dialog.replaceAll'
                      : 'dialog.replaceWithoutSafetyCopy',
                  )
                : t('dialog.import')}
          </Button>
        </>
      }
    >
      <p className="text-sm text-slate-600 dark:text-slate-400">
        <Trans
          t={t}
          i18nKey={catalog ? 'dialog.sourceBundle' : 'dialog.sourceFile'}
          values={{ name: sourceName }}
          components={{ strong: <strong /> }}
        />
      </p>
      {options}
      {prepared === null && <p aria-busy="true">{t('dialog.checking')}</p>}
      {prepared && !prepared.ok && (
        <div
          role="alert"
          className="rounded-md bg-red-50 p-3 text-sm text-red-900 dark:bg-red-950 dark:text-red-100"
        >
          <p className="font-medium">{t('dialog.cannotImport')}</p>
          <ul className="mt-1 list-disc pl-5">
            {prepared.errors.slice(0, 8).map((e, i) => (
              <li key={i}>{e}</li>
            ))}
          </ul>
          {prepared.errors.length > 8 && (
            <p className="mt-1">{t('dialog.moreErrors', { count: prepared.errors.length - 8 })}</p>
          )}
        </div>
      )}
      {prepared?.ok && (
        <>
          {purpose === 'import' ? (
            <fieldset className="space-y-2">
              <legend className="mb-1 text-sm font-medium">{t('dialog.howToImport')}</legend>
              <label className="flex items-start gap-2 text-sm">
                <input
                  type="radio"
                  name="mode"
                  className="mt-0.5 accent-indigo-600"
                  checked={mode === 'merge'}
                  onChange={() => setMode('merge')}
                />
                <span>
                  {t('dialog.merge.label')}
                  <span className="block text-xs text-slate-500">{t('dialog.merge.hint')}</span>
                </span>
              </label>
              {mode === 'merge' && (
                <div className="pl-6">
                  <CheckboxField
                    label={t('dialog.merge.overwriteLabel')}
                    hint={t('dialog.merge.overwriteHint')}
                    checked={overwrite}
                    onChange={(e) => setOverwrite(e.target.checked)}
                  />
                </div>
              )}
              {!catalog && (
                <label className="flex items-start gap-2 text-sm">
                  <input
                    type="radio"
                    name="mode"
                    className="mt-0.5 accent-indigo-600"
                    checked={mode === 'replace'}
                    onChange={() => setMode('replace')}
                  />
                  <span>
                    {t('dialog.replace.label')}
                    <span className="block text-xs text-slate-500">{t('dialog.replace.hint')}</span>
                  </span>
                </label>
              )}
            </fieldset>
          ) : (
            <p
              role="alert"
              className="rounded-md bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-100"
            >
              <Trans t={t} i18nKey="dialog.restoreNotice" components={{ strong: <strong /> }} />
            </p>
          )}
          {preview ? (
            <CountsTable counts={preview.counts} />
          ) : (
            <p aria-busy="true">{t('dialog.workingOutChanges')}</p>
          )}
          {mode === 'merge' && deletedInFile.decks + deletedInFile.cards > 0 && (
            <div className="space-y-2 text-sm" data-testid="deleted-in-file">
              <p>
                {t(
                  restoreDeleted
                    ? 'dialog.deletedInFile.willReturn'
                    : 'dialog.deletedInFile.stayDeleted',
                  {
                    items: describeCounts(deletedInFile, true),
                  },
                )}
              </p>
              <CheckboxField
                label={t('dialog.deletedInFile.bringBack')}
                hint={t('dialog.deletedInFile.bringBackHint')}
                checked={restoreDeleted}
                onChange={(e) => setRestoreDeleted(e.target.checked)}
              />
            </div>
          )}
          {mode === 'replace' && (
            <p className="text-sm" data-testid="safety-note">
              {t('dialog.safetyNote')}
            </p>
          )}
          {mode === 'replace' && hasStudySettings(prepared.bundle) && (
            <p className="text-sm" data-testid="restores-settings">
              {t('dialog.restoresSettings')}
            </p>
          )}
          {prepared.warnings.length > 0 && (
            <details className="text-sm">
              <summary className="cursor-pointer pointer-coarse:py-3">
                {t('counts.warnings', { count: prepared.warnings.length })}
              </summary>
              <ul className="mt-1 max-h-32 list-disc overflow-y-auto pl-5">
                {prepared.warnings.slice(0, 50).map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            </details>
          )}
        </>
      )}
      {mode === 'replace' && safetyProblem && (
        <p
          role="alert"
          className="text-sm text-red-600 dark:text-red-400"
          data-testid="safety-problem"
        >
          {safetyProblem}
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
          {t('dialog.importFailed', { message: error })}
        </p>
      )}
    </Dialog>
  );
}
