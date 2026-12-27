import { fireEvent, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createDeck, getSetting, setSetting, SETTING_KEYS } from '../src/db/index.ts';
import { BackupFolderError, type FolderState } from '../src/features/importExport/backupFolder.ts';
import { BackupBanner } from '../src/features/importExport/BackupBanner.tsx';
import { loadAutoBackupSetting } from '../src/features/importExport/autoBackup.ts';
import { BackupFolderCard } from '../src/features/importExport/BackupFolderCard.tsx';
import type { FolderHandle } from '../src/lib/fileAccess.ts';
import { freshDb } from './helpers.ts';
import { renderWithApp } from './render.tsx';

// jsdom cannot hold a real folder handle, so the views are driven by a stand-in for the hook.
const folder = vi.hoisted(() => ({
  state: undefined as unknown,
  reconnect: vi.fn(async () => {}),
  store: { get: vi.fn(), set: vi.fn(), clear: vi.fn(async () => {}) },
  resolve: vi.fn(async (): Promise<unknown> => null),
}));
vi.mock('../src/features/importExport/useBackupFolder.ts', () => ({
  useBackupFolder: () => ({
    state: folder.state,
    store: folder.store,
    reconnect: folder.reconnect,
  }),
}));
vi.mock('../src/features/importExport/backupFolder.ts', async (original) => ({
  ...(await original<object>()),
  resolveFolderSink: folder.resolve,
}));

const handle = { kind: 'directory', name: 'data' } as unknown as FolderHandle;
const setState = (state: FolderState | undefined) => {
  folder.state = state;
};

beforeEach(() => {
  setState(undefined);
  folder.reconnect.mockClear();
  folder.store.clear.mockClear();
});

describe('<BackupBanner> with a linked folder', () => {
  async function dbWithDeck(freshBackup: boolean) {
    const db = freshDb();
    await createDeck(db, { title: 'D' });
    if (freshBackup) await setSetting(db, SETTING_KEYS.lastBackupAt, Date.now());
    return db;
  }

  it('asks to reconnect even though the last backup is recent, and reconnects on click', async () => {
    setState({ status: 'needs-permission', name: 'data', handle });
    renderWithApp(<BackupBanner />, { db: await dbWithDeck(true) });
    const banner = await screen.findByTestId('backup-banner');
    expect(banner.textContent).toContain('“data” is disconnected');
    expect(screen.queryByRole('button', { name: 'Back up now' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Reconnect folder' }));
    expect(folder.reconnect).toHaveBeenCalledTimes(1);
  });

  it('waits for something to protect before asking', async () => {
    setState({ status: 'needs-permission', name: 'data', handle });
    const db = freshDb();
    renderWithApp(<BackupBanner />, { db });
    expect(screen.queryByTestId('backup-banner')).toBeNull();

    await createDeck(db, { title: 'D' });
    expect(await screen.findByTestId('backup-banner')).toBeTruthy();
  });

  it('can be snoozed like the ordinary reminder', async () => {
    setState({ status: 'needs-permission', name: 'data', handle });
    const db = await dbWithDeck(true);
    renderWithApp(<BackupBanner />, { db });
    fireEvent.click(await screen.findByRole('button', { name: 'Remind me in 3 days' }));
    await waitFor(() => expect(screen.queryByTestId('backup-banner')).toBeNull());
  });

  it('stays quiet while connected with a recent backup, then gives the ordinary reminder once it is old', async () => {
    setState({ status: 'ready', name: 'data', handle });
    const db = await dbWithDeck(true);
    renderWithApp(<BackupBanner />, { db });
    await waitFor(() => expect(screen.queryByTestId('backup-banner')).toBeNull());

    await setSetting(db, SETTING_KEYS.lastBackupAt, Date.now() - 8 * 86_400_000);
    expect((await screen.findByTestId('backup-banner')).textContent).toMatch(/over a week old/i);
    expect(screen.getByRole('button', { name: 'Back up now' })).toBeTruthy();
  });

  it('records a refused folder permission as a failed backup', async () => {
    setState({ status: 'ready', name: 'data', handle });
    folder.resolve.mockRejectedValueOnce(new BackupFolderError('permission', 'data'));
    const db = await dbWithDeck(false);
    await setSetting(db, SETTING_KEYS.lastBackupAt, Date.now() - 8 * 86_400_000);
    renderWithApp(<BackupBanner />, { db });

    fireEvent.click(await screen.findByRole('button', { name: 'Back up now' }));

    expect(await screen.findByText(/Backup failed: .*permission.*“data”/)).toBeTruthy();
    expect(await getSetting(db, SETTING_KEYS.backupLastError, null)).toMatchObject({
      message: 'backup folder permission: data',
    });
    expect(await getSetting(db, SETTING_KEYS.backupLastAttemptAt, null)).toEqual(
      expect.any(Number),
    );
  });
});

describe('<BackupFolderCard>', () => {
  const run = vi.fn(async () => {});
  const renderCard = (busy = false) => renderWithApp(<BackupFolderCard run={run} busy={busy} />);

  beforeEach(() => run.mockClear());

  it('shows nothing until the state is known, and an honest note where the browser cannot do it', async () => {
    const pending = renderCard();
    expect(screen.queryByTestId('backup-folder')).toBeNull();
    pending.unmount();

    setState({ status: 'unsupported' });
    renderCard();
    expect(screen.getByTestId('backup-folder-unsupported').textContent).toMatch(/Chrome or Edge/);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('offers to choose a folder when none is linked', () => {
    setState({ status: 'unlinked' });
    renderCard();
    expect(screen.getByTestId('backup-folder-status').textContent).toBe('No backup folder chosen.');
    expect(screen.getByRole('button', { name: 'Choose backup folder…' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Unlink' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Back up now' })).toBeNull();
  });

  it('backs up to the linked folder without embedding images, and unlinks on request', async () => {
    setState({ status: 'ready', name: 'data', handle });
    renderCard();
    expect(screen.getByTestId('backup-folder-status').textContent).toContain('“data”');

    // Images go into the folder's media subfolder, so the "include images" choice does not apply here.
    fireEvent.click(screen.getByRole('button', { name: 'Back up now' }));
    expect(run).toHaveBeenCalledWith();

    fireEvent.click(screen.getByRole('button', { name: 'Unlink' }));
    await waitFor(() => expect(folder.store.clear).toHaveBeenCalledTimes(1));
  });

  describe('automatic backups', () => {
    it('is switched on daily by default, and saves a changed choice', async () => {
      setState({ status: 'ready', name: 'data', handle });
      const { db } = renderCard();
      const box = await screen.findByRole('checkbox', { name: /Back up automatically/ });
      expect((box as HTMLInputElement).checked).toBe(true);
      const interval = screen.getByLabelText('At most once every') as HTMLSelectElement;
      expect(interval.value).toBe('day');
      expect([...interval.options].map((o) => o.textContent)).toEqual(['hour', 'day', 'week']);
      expect(screen.queryByTestId('auto-backup-paused')).toBeNull();

      fireEvent.change(interval, { target: { value: 'week' } });
      await waitFor(async () =>
        expect(await loadAutoBackupSetting(db)).toEqual({ enabled: true, interval: 'week' }),
      );

      fireEvent.click(box);
      await waitFor(async () =>
        expect(await loadAutoBackupSetting(db)).toEqual({ enabled: false, interval: 'week' }),
      );
      await waitFor(() => expect(screen.queryByLabelText('At most once every')).toBeNull());
    });

    it('says it is paused while the folder needs permission, and not when it is off', async () => {
      setState({ status: 'needs-permission', name: 'data', handle });
      const { db } = renderCard();
      expect((await screen.findByTestId('auto-backup-paused')).textContent).toMatch(/reconnect/);

      fireEvent.click(screen.getByRole('checkbox', { name: /Back up automatically/ }));
      await waitFor(async () => expect((await loadAutoBackupSetting(db)).enabled).toBe(false));
      await waitFor(() => expect(screen.queryByTestId('auto-backup-paused')).toBeNull());
    });

    it('needs a folder: without one it only says so', () => {
      setState({ status: 'unlinked' });
      renderCard();
      expect(screen.getByTestId('auto-backup-needs-folder').textContent).toMatch(
        /need a backup folder/,
      );
      expect(screen.queryByTestId('auto-backup')).toBeNull();
    });
  });

  it('offers Reconnect instead of Back up now when permission is needed', () => {
    setState({ status: 'needs-permission', name: 'data', handle });
    renderCard();
    expect(screen.getByTestId('backup-folder-status').textContent).toMatch(/needs your permission/);
    expect(screen.queryByRole('button', { name: 'Back up now' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Reconnect' }));
    expect(folder.reconnect).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Change folder…' })).toBeTruthy();
  });
});
