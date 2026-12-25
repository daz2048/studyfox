import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { Button } from '../../components/Button.tsx';
import { useDb } from '../../components/DbContext.tsx';
import { ConfirmDialog, Dialog } from '../../components/Dialog.tsx';
import { CheckboxField, SelectField, TextField } from '../../components/Field.tsx';
import { useToast } from '../../components/Toast.tsx';
import { tableCounts, deleteAllData } from '../../db/repositories/counts.ts';
import { listImportRuns } from '../../db/repositories/importRuns.ts';
import {
  getPersistenceStatus,
  requestPersistence,
  storageEstimate,
  type PersistenceStatus,
} from '../../db/persist.ts';
import { canPickDirectory, pickDirectoryFiles } from '../../lib/fileAccess.ts';
import { formatBytes, formatDateTime } from '../../lib/format.ts';
import { currentLocale, i18n } from '../../i18n/index.ts';
import {
  useBackupAction,
  useLastBackup,
  useLastVerifiedBackup,
} from '../importExport/BackupBanner.tsx';
import { ExportDialog } from '../importExport/ExportDialog.tsx';
import { ImportDialog } from '../importExport/ImportDialog.tsx';
import { BackupFolderCard } from '../importExport/BackupFolderCard.tsx';
import { SafetyCopies } from '../importExport/SafetyCopies.tsx';
import {
  SafetyCopyError,
  safetyErrorMessage,
  takeSafetyCopy,
} from '../importExport/safetyCopies.ts';
import { ImportFlow } from '../importExport/ImportFlow.tsx';
import { IMPORT_ACCEPT } from '../importExport/sniffImportFile.ts';
import { MascotPicker } from '../mascots/MascotPicker.tsx';
import { UmbrellaPicker } from '../mascots/UmbrellaPicker.tsx';
import { NameSettings } from '../profile/NameSettings.tsx';
import { LanguagePicker } from '../language/LanguagePicker.tsx';
import { APP_NAME } from '../../lib/project.ts';
import {
  BackgroundPicker,
  PalettePicker,
  SceneryControls,
} from '../appearance/AppearancePickers.tsx';
import { WeatherSettings } from '../weather/WeatherSettings.tsx';
import { ThemePicker } from '../theme/ThemePicker.tsx';
import { backupErrorMessage } from '../importExport/backup.ts';
import { notifyFolderChanged } from '../importExport/backupFolder.ts';
import { importMediaFiles } from '../importExport/mediaFolder.ts';
import {
  describeImageLoad,
  imageLoadFellShort,
  loadImagesFromLinkedFolder,
} from '../importExport/restoreImages.ts';
import { useBackupFolder } from '../importExport/useBackupFolder.ts';
import {
  loadStudySettings,
  normaliseStudySettings,
  QUESTION_MODES,
  saveStudySettings,
  type StudySettings,
} from './studySettings.ts';
import { VersionLink } from '../releases/ReleaseNotesPage.tsx';
import { loadStreakSeed, resetStreakSeed } from '../stats/streakSeed.ts';
import { useGemsEnabled } from '../gems/hooks.ts';
import { setSetting, SETTING_KEYS } from '../../db/repositories/settings.ts';
import type { QuestionMode } from '@julia-studyfox/core';

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section
      aria-labelledby={id}
      className="rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900"
    >
      <h2 id={id} className="mb-3 text-lg font-semibold">
        {title}
      </h2>
      <div className="space-y-3">{children}</div>
    </section>
  );
}

export function SettingsPage() {
  const { t } = useTranslation('settings');
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">{t('title')}</h1>
      <Section id="name-heading" title={t('name.title')}>
        <NameSettings />
      </Section>
      <AppearanceSection />
      <StorageSection />
      <BackupSection />
      <ImportSection />
      <ExportSection />
      <StudySection />
      <DataSection />
      <AboutSection />
      <DangerSection />
    </div>
  );
}

function AppearanceSection() {
  const { t } = useTranslation('settings');
  return (
    <Section id="appearance-heading" title={t('appearance.title')}>
      <ThemePicker />
      <p className="text-sm text-slate-600 dark:text-slate-400">{t('appearance.themeHelp')}</p>
      <PalettePicker />
      <BackgroundPicker />
      <SceneryControls />
      <WeatherSettings />
      <p className="text-sm text-slate-600 dark:text-slate-400">{t('appearance.deviceOnly')}</p>
      <LanguagePicker />
      <MascotPicker />
      <UmbrellaPicker />
    </Section>
  );
}

/** How many missing images the list names; the rest are counted. */
const MISSING_LISTED = 50;

const PERSIST_KEY = {
  granted: 'storage.persistent',
  'not-granted': 'storage.notPersistent',
  unsupported: 'storage.unsupported',
} as const satisfies Record<PersistenceStatus, string>;

function StorageSection() {
  const { t } = useTranslation('settings');
  const toast = useToast();
  const [status, setStatus] = useState<PersistenceStatus | null>(null);
  const [estimate, setEstimate] = useState<{ usage: number; quota: number } | null>(null);

  useEffect(() => {
    void getPersistenceStatus().then(setStatus);
    void storageEstimate().then(setEstimate);
  }, []);

  return (
    <Section id="storage-heading" title={t('storage.title')}>
      <p data-testid="persistence-status" className="text-sm">
        {status === null ? t('storage.checking') : t(PERSIST_KEY[status])}
      </p>
      {estimate && (
        <p className="text-sm text-slate-600 dark:text-slate-400">
          {t('storage.usage', {
            used: formatBytes(estimate.usage),
            quota: formatBytes(estimate.quota),
          })}
        </p>
      )}
      {status !== 'granted' && status !== 'unsupported' && (
        <Button
          onClick={() =>
            void requestPersistence().then((next) => {
              setStatus(next);
              toast(
                next === 'granted' ? t('storage.nowPersistent') : t('storage.notGranted'),
                next === 'granted' ? 'success' : 'info',
              );
            })
          }
        >
          {t('storage.request')}
        </Button>
      )}
      <p className="text-sm text-slate-600 dark:text-slate-400">
        On a phone, add {APP_NAME} to your home screen (iPhone: Share, then Add to Home Screen;
        Android: browser menu, then Install app). It then opens like an app, works without a
        connection, and phones are far less likely to clear its data. Your cards stay on this
        device: use Backup and restore to move them between devices.
      </p>
    </Section>
  );
}

function FileButton({
  label,
  accept,
  multiple,
  testId,
  onFiles,
  variant,
}: {
  label: string;
  accept?: string;
  multiple?: boolean;
  testId: string;
  onFiles: (files: File[]) => void;
  variant?: 'primary' | 'secondary';
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <Button variant={variant} onClick={() => input.current?.click()}>
        {label}
      </Button>
      <input
        ref={input}
        type="file"
        hidden
        data-testid={testId}
        accept={accept}
        multiple={multiple}
        onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          e.target.value = '';
          if (files.length > 0) onFiles(files);
        }}
      />
    </>
  );
}

function BackupSection() {
  const { t } = useTranslation('settings');
  const last = useLastBackup();
  const verified = useLastVerifiedBackup();
  const { run, busy } = useBackupAction();
  const [includeMedia, setIncludeMedia] = useState(false);
  const [restoreFile, setRestoreFile] = useState<File | null>(null);

  return (
    <Section id="backup-heading" title={t('backup.title')}>
      <p className="text-sm" data-testid="last-backup">
        {last ? t('backup.last', { when: formatDateTime(last) }) : t('backup.none')}
      </p>
      {verified ? (
        <p className="text-sm" data-testid="last-verified-backup">
          {t('backup.lastVerified', { when: formatDateTime(verified) })}
        </p>
      ) : null}
      <CheckboxField
        label={t('backup.includeMedia')}
        hint={t('backup.includeMediaHint')}
        checked={includeMedia}
        onChange={(e) => setIncludeMedia(e.target.checked)}
      />
      <BackupFolderCard run={run} busy={busy} />
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" disabled={busy} onClick={() => void run(includeMedia, 'manual')}>
          {busy ? t('backup.backingUp') : t('backup.export')}
        </Button>
        <FileButton
          label={t('backup.restore')}
          accept=".json,application/json"
          testId="restore-input"
          onFiles={(files) => setRestoreFile(files[0] ?? null)}
        />
      </div>
      <p className="text-xs text-slate-500 dark:text-slate-400">{t('backup.help')}</p>
      {restoreFile && (
        <ImportDialog file={restoreFile} purpose="restore" onClose={() => setRestoreFile(null)} />
      )}
      <SafetyCopies />
    </Section>
  );
}

function ImportSection() {
  const { t } = useTranslation('settings');
  const db = useDb();
  const toast = useToast();
  const [file, setFile] = useState<File | null>(null);
  const [progress, setProgress] = useState<string | null>(null);
  const missingIds = useLiveQuery(() => db.media.filter((m) => !m.blob).primaryKeys(), [db]);
  const { state: folder } = useBackupFolder();
  const folderLinked = folder?.status === 'ready' || folder?.status === 'needs-permission';

  const loadMedia = async (files: File[]) => {
    try {
      const result = await importMediaFiles(db, files, (done, total) =>
        setProgress(t('import.checking', { done, total })),
      );
      const bits = [
        t('import.loaded', { count: result.loaded }),
        t('import.alreadyStored', { count: result.alreadyHad }),
      ];
      if (result.mismatched.length)
        bits.push(t('import.mismatched', { count: result.mismatched.length }));
      if (result.ignored.length) bits.push(t('import.ignored', { count: result.ignored.length }));
      const summary = new Intl.ListFormat(currentLocale(), { style: 'long', type: 'unit' }).format(
        bits,
      );
      toast(t('import.mediaResult', { summary }), result.mismatched.length ? 'error' : 'success');
    } catch (e) {
      toast(t('import.loadFailed', { error: e instanceof Error ? e.message : String(e) }), 'error');
    } finally {
      setProgress(null);
    }
  };

  // From the click, so the browser can ask again for a folder permission that lapsed.
  const loadFromBackupFolder = async () => {
    try {
      const images = await loadImagesFromLinkedFolder(db, {
        ask: true,
        onProgress: (done, total) => setProgress(t('import.checking', { done, total })),
      });
      if (images)
        toast(describeImageLoad(images), imageLoadFellShort(images) ? 'error' : 'success');
    } catch (e) {
      toast(t('import.loadFailed', { error: backupErrorMessage(e) }), 'error');
    } finally {
      setProgress(null);
      notifyFolderChanged();
    }
  };

  const pickFolder = async () => {
    try {
      const files = await pickDirectoryFiles();
      if (files) await loadMedia(files);
    } catch (e) {
      toast(
        t('import.folderFailed', { error: e instanceof Error ? e.message : String(e) }),
        'error',
      );
    }
  };

  return (
    <Section id="import-heading" title={t('import.title')}>
      <p className="text-sm text-slate-600 dark:text-slate-400">{t('import.intro')}</p>
      <div className="flex flex-wrap gap-2">
        <FileButton
          label={t('import.bundle')}
          variant="primary"
          accept={IMPORT_ACCEPT}
          testId="import-input"
          onFiles={(f) => setFile(f[0] ?? null)}
        />
        {canPickDirectory() ? (
          <Button onClick={() => void pickFolder()}>{t('import.loadFolder')}</Button>
        ) : (
          <FileButton
            label={t('import.loadFiles')}
            multiple
            accept="image/*"
            testId="media-input"
            onFiles={(f) => void loadMedia(f)}
          />
        )}
      </div>
      <p className="text-xs text-slate-500 dark:text-slate-400">
        <Trans
          t={t}
          i18nKey="import.matchHelp"
          components={[
            <code key="0">&lt;sha256&gt;.&lt;ext&gt;</code>,
            <code key="1">data/media</code>,
          ]}
        />
      </p>
      {progress && (
        <p role="status" className="text-sm">
          {progress}
        </p>
      )}
      {missingIds !== undefined && missingIds.length > 0 && (
        <div className="space-y-2 text-sm text-amber-700 dark:text-amber-300">
          <details data-testid="media-missing">
            <summary className="cursor-pointer pointer-coarse:py-3">
              {t('import.missing', { count: missingIds.length })}
            </summary>
            <ul className="mt-1 max-h-32 list-disc overflow-y-auto pl-5 font-mono text-xs">
              {missingIds.slice(0, MISSING_LISTED).map((id) => (
                <li key={id}>{id}</li>
              ))}
            </ul>
            {missingIds.length > MISSING_LISTED && (
              <p className="mt-1">
                {i18n.t('importExport:dialog.moreErrors', {
                  count: missingIds.length - MISSING_LISTED,
                })}
              </p>
            )}
          </details>
          {folderLinked && (
            <Button onClick={() => void loadFromBackupFolder()}>
              {t('import.loadFromBackup')}
            </Button>
          )}
        </div>
      )}
      {file && <ImportFlow file={file} onClose={() => setFile(null)} />}
    </Section>
  );
}

function ExportSection() {
  const { t } = useTranslation('settings');
  const [open, setOpen] = useState(false);
  return (
    <Section id="export-heading" title={t('export.title')}>
      <p className="text-sm text-slate-600 dark:text-slate-400">{t('export.intro')}</p>
      <div>
        <Button onClick={() => setOpen(true)} data-testid="export-open">
          {t('export.open')}
        </Button>
      </div>
      {open && <ExportDialog onClose={() => setOpen(false)} />}
    </Section>
  );
}

function StudySection() {
  const { t } = useTranslation('settings');
  const db = useDb();
  const toast = useToast();
  // Number inputs are edited as text so that "0." can be typed on the way to "0.95".
  const [draft, setDraft] = useState<{
    newPerDay: string;
    questionMode: QuestionMode;
    desiredRetention: string;
  } | null>(null);

  // Serialised so the form is only reset when a stored value really changes (for example after a
  // restore), not whenever another settings row such as the last backup time is written.
  const stored = useLiveQuery(async () => JSON.stringify(await loadStudySettings(db)), [db]);
  useEffect(() => {
    if (stored === undefined) return;
    const s = JSON.parse(stored) as StudySettings;
    setDraft({
      newPerDay: String(s.newPerDay),
      questionMode: s.questionMode,
      desiredRetention: String(s.desiredRetention),
    });
  }, [stored]);
  if (!draft) return null;

  return (
    <Section id="study-heading" title={t('study.title')}>
      <form
        className="grid gap-3 sm:grid-cols-3"
        onSubmit={(e) => {
          e.preventDefault();
          void saveStudySettings(db, normaliseStudySettings(draft)).then((saved) => {
            setDraft({
              newPerDay: String(saved.newPerDay),
              questionMode: saved.questionMode,
              desiredRetention: String(saved.desiredRetention),
            });
            toast(t('study.saved'), 'success');
          });
        }}
      >
        <TextField
          label={t('study.newPerDay')}
          type="number"
          min={0}
          max={1000}
          value={draft.newPerDay}
          onChange={(e) => setDraft({ ...draft, newPerDay: e.target.value })}
        />
        <SelectField
          label={t('study.questionStyle')}
          hint={t('study.questionStyleHint')}
          value={draft.questionMode}
          onChange={(e) => setDraft({ ...draft, questionMode: e.target.value as QuestionMode })}
        >
          {QUESTION_MODES.map((m) => (
            <option key={m.value} value={m.value}>
              {t(`study.modes.${m.value}`)}
            </option>
          ))}
        </SelectField>
        <TextField
          label={t('study.desiredRetention')}
          type="number"
          min={0.7}
          max={0.99}
          step={0.01}
          hint={t('study.desiredRetentionHint')}
          value={draft.desiredRetention}
          onChange={(e) => setDraft({ ...draft, desiredRetention: e.target.value })}
        />
        <div className="sm:col-span-3">
          <Button type="submit" variant="primary">
            {t('study.save')}
          </Button>
        </div>
      </form>
      <StreakReset />
      <GemsSwitch />
    </Section>
  );
}

function StreakReset() {
  const { t } = useTranslation('settings');
  const db = useDb();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const seed = useLiveQuery(async () => (await loadStreakSeed(db)) ?? null, [db]);
  if (seed === undefined) return null;
  const days = seed?.days ?? 0;
  return (
    <div className="border-t border-slate-200 pt-3 dark:border-slate-800">
      <h3 className="mb-1 font-semibold">{t('streak.title')}</h3>
      <p className="mb-2 text-sm text-slate-600 dark:text-slate-400">
        {days > 0 ? t('streak.help', { count: days }) : t('streak.none')}
      </p>
      {days > 0 && (
        <Button onClick={() => setOpen(true)} data-testid="streak-reset">
          {t('streak.reset')}
        </Button>
      )}
      {open && (
        <ConfirmDialog
          title={t('streak.dialogTitle')}
          confirmLabel={t('streak.confirm')}
          danger
          onClose={() => setOpen(false)}
          onConfirm={async () => {
            await resetStreakSeed(db, Date.now());
            setOpen(false);
            toast(t('streak.done'), 'success');
          }}
        >
          {t('streak.dialogBody', { count: days })}
        </ConfirmDialog>
      )}
    </div>
  );
}

function GemsSwitch() {
  const { t } = useTranslation('settings');
  const db = useDb();
  const stored = useGemsEnabled();
  const [chosen, setChosen] = useState<boolean | null>(null);
  const enabled = chosen ?? stored;
  if (enabled === undefined) return null;
  return (
    <div className="border-t border-slate-200 pt-3 dark:border-slate-800">
      <h3 className="mb-1 font-semibold">{t('gems.title')}</h3>
      <CheckboxField
        label={t('gems.show')}
        hint={t('gems.help')}
        checked={enabled}
        onChange={(e) => {
          setChosen(e.target.checked);
          void setSetting(db, SETTING_KEYS.gemsEnabled, e.target.checked);
        }}
      />
    </div>
  );
}

function DataSection() {
  const { t } = useTranslation('settings');
  const db = useDb();
  const counts = useLiveQuery(() => tableCounts(db), [db]);
  const runs = useLiveQuery(async () => (await listImportRuns(db)).slice(0, 5), [db]);
  const items = [
    'folders',
    'decks',
    'cards',
    'schedule',
    'reviewLogs',
    'media',
    'deletions',
  ] as const;
  return (
    <Section id="data-heading" title={t('data.title')}>
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-7" data-testid="data-summary">
        {items.map((key) => (
          <div key={key}>
            <dt className="text-xs text-slate-500">{t(`data.labels.${key}`)}</dt>
            <dd className="text-xl font-semibold" data-testid={`count-${key}`}>
              {counts ? counts[key] : '…'}
            </dd>
          </div>
        ))}
      </dl>
      {runs && runs.length > 0 && (
        <details className="text-sm">
          <summary className="cursor-pointer pointer-coarse:py-3">
            {t('data.recentImports')}
          </summary>
          <ul className="mt-1 space-y-1">
            {runs.map((r) => (
              <li key={r.id}>
                {t('data.recentRun', {
                  when: formatDateTime(r.startedAt),
                  source: r.source,
                  mode: r.mode,
                  added: r.counts.cards.added,
                  updated: r.counts.cards.updated,
                  skipped: r.counts.cards.skipped,
                })}
              </li>
            ))}
          </ul>
        </details>
      )}
    </Section>
  );
}

function AboutSection() {
  const { t } = useTranslation('settings');
  return (
    <Section id="about-heading" title={t('about.title')}>
      <p>
        <VersionLink />
      </p>
    </Section>
  );
}

function DangerSection() {
  const { t } = useTranslation('settings');
  const db = useDb();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  // Set when the safety copy could not be made; the next click deletes without one.
  const [safetyProblem, setSafetyProblem] = useState<string | null>(null);

  const close = () => {
    setOpen(false);
    setTyped('');
    setSafetyProblem(null);
  };

  const wipe = async () => {
    if (safetyProblem === null) {
      try {
        await takeSafetyCopy(db, 'pre-delete');
      } catch (e) {
        if (!(e instanceof SafetyCopyError)) throw e;
        setSafetyProblem(safetyErrorMessage(e));
        return;
      }
    }
    await deleteAllData(db);
    close();
    toast(t('danger.deleted'), 'success');
  };

  return (
    <section
      aria-labelledby="danger-heading"
      className="rounded-lg border border-red-300 bg-white p-4 dark:border-red-900 dark:bg-slate-900"
    >
      <h2 id="danger-heading" className="mb-2 text-lg font-semibold text-red-700 dark:text-red-400">
        {t('danger.title')}
      </h2>
      <p className="mb-3 text-sm">{t('danger.intro')}</p>
      <Button variant="danger" onClick={() => setOpen(true)}>
        {t('danger.open')}
      </Button>
      {open && (
        <Dialog
          title={t('danger.dialogTitle')}
          onClose={close}
          footer={
            <>
              <Button onClick={close}>{t('danger.cancel')}</Button>
              <Button variant="danger" disabled={typed !== 'DELETE'} onClick={() => void wipe()}>
                {safetyProblem === null
                  ? t('danger.confirmButton')
                  : t('danger.deleteWithoutSafetyCopy')}
              </Button>
            </>
          }
        >
          <p className="text-sm">
            <Trans t={t} i18nKey="danger.warning" components={[<strong key="0" />]} />
          </p>
          <TextField
            label={t('danger.typeLabel')}
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            data-autofocus
            autoComplete="off"
          />
          {safetyProblem && (
            <p role="alert" className="text-sm text-red-600 dark:text-red-400">
              {safetyProblem}
            </p>
          )}
        </Dialog>
      )}
    </section>
  );
}
