import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AppDb } from '../src/db/dexie.ts';
import { createDeck, getSetting, setSetting, SETTING_KEYS } from '../src/db/index.ts';
import { BackupBanner } from '../src/features/importExport/BackupBanner.tsx';
import { DAY, freshDb, qaCard, reviewLog } from './helpers.ts';
import { renderWithApp } from './render.tsx';

/** A deck with `count` cards; `origin` marks them as imported, which a backup reminder does not wait for. */
async function deckWithCards(db: AppDb, count: number, imported = false) {
  const deck = await createDeck(db, { title: 'D' });
  const origin = { source: 'gizmo' as const, gizmoId: 'g', scrapedAt: 1 };
  await db.cards.bulkAdd(
    Array.from({ length: count }, (_, i) => ({
      ...qaCard(
        `c${i}`,
        deck.id,
        `Q${i}`,
        undefined,
        imported ? { origin: { ...origin, gizmoId: `g${i}` } } : {},
      ),
      contentHash: `h${i}`,
    })),
  );
  return deck;
}

describe('<BackupBanner>', () => {
  afterEach(() => vi.restoreAllMocks());

  it('stays hidden while there is nothing worth backing up', async () => {
    const db = freshDb();
    const deck = await deckWithCards(db, 9);
    renderWithApp(<BackupBanner />, { db });
    expect(screen.queryByTestId('backup-banner')).toBeNull();

    await db.cards.add({ ...qaCard('own9', deck.id, 'Own 9'), contentHash: 'o9' });
    expect(await screen.findByTestId('backup-banner')).toBeTruthy();
  });

  it('nags once there are ten of your own cards and no backup was ever made', async () => {
    const db = freshDb();
    await deckWithCards(db, 10);
    renderWithApp(<BackupBanner />, { db });
    expect((await screen.findByTestId('backup-banner')).textContent).toMatch(/never backed up/i);
    expect(screen.getByRole('button', { name: 'Back up now' })).toBeTruthy();
  });

  it('waits after importing decks until there are ten own cards or 30 minutes of study', async () => {
    const db = freshDb();
    const deck = await deckWithCards(db, 50, true);
    await db.cards.bulkAdd(
      Array.from({ length: 9 }, (_, i) => ({
        ...qaCard(`own${i}`, deck.id, `Own ${i}`),
        contentHash: `o${i}`,
      })),
    );
    // 29 minutes: five ten-minute answers count as five minutes each (a longer pause is capped), plus four one-minute ones.
    await db.reviewLogs.bulkAdd([
      ...Array.from({ length: 5 }, (_, i) =>
        reviewLog(`long${i}`, 'c0', deck.id, { durationMs: 10 * 60_000 }),
      ),
      ...Array.from({ length: 4 }, (_, i) =>
        reviewLog(`short${i}`, 'c0', deck.id, { durationMs: 60_000 }),
      ),
    ]);
    await db.cards.add({ ...qaCard('own9', deck.id, 'Own 9'), contentHash: 'o9' });
    renderWithApp(<BackupBanner />, { db });
    expect(await screen.findByTestId('backup-banner')).toBeTruthy();

    await db.cards.delete('own9');
    await waitFor(() => expect(screen.queryByTestId('backup-banner')).toBeNull());

    await db.reviewLogs.add(reviewLog('short4', 'c0', deck.id, { durationMs: 60_000 }));
    expect((await screen.findByTestId('backup-banner')).textContent).toMatch(/never backed up/i);

    await db.reviewLogs.clear();
    await waitFor(() => expect(screen.queryByTestId('backup-banner')).toBeNull());
    await db.cards.add({ ...qaCard('own9', deck.id, 'Own 9'), contentHash: 'o9' });
    expect(await screen.findByTestId('backup-banner')).toBeTruthy();
  });

  it('nags again once the last backup is more than a week old, and not before', async () => {
    const db = freshDb();
    await createDeck(db, { title: 'D' });
    await setSetting(db, 'lastBackupAt', Date.now() - 8 * DAY);
    renderWithApp(<BackupBanner />, { db });
    expect((await screen.findByTestId('backup-banner')).textContent).toMatch(/over a week old/i);

    await setSetting(db, 'lastBackupAt', Date.now() - 6 * DAY);
    await waitFor(() => expect(screen.queryByTestId('backup-banner')).toBeNull());

    await setSetting(db, 'lastBackupAt', Date.now() - 8 * DAY);
    expect((await screen.findByTestId('backup-banner')).textContent).toMatch(/over a week old/i);
  });

  it('trusts the last verified backup over a newer unverified one', async () => {
    const db = freshDb();
    await createDeck(db, { title: 'D' });
    await setSetting(db, SETTING_KEYS.lastBackupAt, Date.now());
    await setSetting(db, SETTING_KEYS.backupLastVerifiedAt, Date.now() - 8 * DAY);
    renderWithApp(<BackupBanner />, { db });
    expect((await screen.findByTestId('backup-banner')).textContent).toMatch(/over a week old/i);

    await setSetting(db, SETTING_KEYS.backupLastVerifiedAt, Date.now());
    await waitFor(() => expect(screen.queryByTestId('backup-banner')).toBeNull());
  });

  it.each(['never', 'stale'] as const)(
    'snoozes a %s reminder without recording a backup',
    async (status) => {
      const db = freshDb();
      await deckWithCards(db, 10);
      const lastBackup = status === 'stale' ? Date.now() - 8 * DAY : null;
      if (lastBackup !== null) await setSetting(db, SETTING_KEYS.lastBackupAt, lastBackup);
      renderWithApp(<BackupBanner />, { db });
      fireEvent.click(await screen.findByRole('button', { name: 'Remind me in 3 days' }));
      await waitFor(() => expect(screen.queryByTestId('backup-banner')).toBeNull());
      expect(await getSetting(db, SETTING_KEYS.lastBackupAt, null)).toBe(lastBackup);
      expect(await getSetting(db, SETTING_KEYS.backupReminderDismissedAt, null)).toEqual(
        expect.any(Number),
      );
    },
  );

  it('shows the reminder at the three-day boundary and if the clock moves backwards', async () => {
    const now = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(now);
    const db = freshDb();
    await deckWithCards(db, 10);
    renderWithApp(<BackupBanner />, { db });
    expect(await screen.findByTestId('backup-banner')).toBeTruthy();

    await setSetting(db, SETTING_KEYS.backupReminderDismissedAt, now - 3 * DAY + 1);
    await waitFor(() => expect(screen.queryByTestId('backup-banner')).toBeNull());
    await setSetting(db, SETTING_KEYS.backupReminderDismissedAt, now - 3 * DAY);
    expect(await screen.findByTestId('backup-banner')).toBeTruthy();

    await setSetting(db, SETTING_KEYS.backupReminderDismissedAt, now);
    await waitFor(() => expect(screen.queryByTestId('backup-banner')).toBeNull());
    await setSetting(db, SETTING_KEYS.backupReminderDismissedAt, now + DAY);
    expect(await screen.findByTestId('backup-banner')).toBeTruthy();
  });

  describe('when the last backup attempt failed', () => {
    const failure = (extra: object = {}) => ({
      at: Date.now(),
      code: null,
      message: 'disk full',
      ...extra,
    });

    it('says what went wrong and offers to try again, whatever the age of the last backup', async () => {
      const db = freshDb();
      await createDeck(db, { title: 'D' });
      await setSetting(db, SETTING_KEYS.lastBackupAt, Date.now());
      renderWithApp(<BackupBanner />, { db });
      await waitFor(() => expect(screen.queryByTestId('backup-banner')).toBeNull());

      await setSetting(db, SETTING_KEYS.backupLastError, failure());
      const banner = await screen.findByTestId('backup-banner');
      expect(banner.textContent).toContain('Your last backup attempt failed.');
      expect(banner.textContent).toContain('disk full');
      expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Back up now' })).toBeNull();

      await db.settings.delete(SETTING_KEYS.backupLastError);
      await waitFor(() => expect(screen.queryByTestId('backup-banner')).toBeNull());
    });

    it('names the folder when the folder was the problem, and can be snoozed', async () => {
      const db = freshDb();
      await createDeck(db, { title: 'D' });
      await setSetting(db, SETTING_KEYS.lastBackupAt, Date.now());
      await setSetting(
        db,
        SETTING_KEYS.backupLastError,
        failure({ folder: { code: 'missing', name: 'data' } }),
      );
      renderWithApp(<BackupBanner />, { db });
      expect((await screen.findByTestId('backup-banner')).textContent).toContain(
        'The folder “data” could not be found.',
      );

      fireEvent.click(screen.getByRole('button', { name: 'Remind me in 3 days' }));
      await waitFor(() => expect(screen.queryByTestId('backup-banner')).toBeNull());
    });

    it('ignores a stored value that is not a failure record', async () => {
      const db = freshDb();
      await createDeck(db, { title: 'D' });
      await setSetting(db, SETTING_KEYS.lastBackupAt, Date.now());
      await setSetting(db, SETTING_KEYS.backupLastError, 'junk');
      renderWithApp(<BackupBanner />, { db });
      await waitFor(() => expect(screen.queryByTestId('backup-banner')).toBeNull());
    });
  });

  it('keeps the reminder visible and reports a snooze save failure', async () => {
    const db = freshDb();
    await deckWithCards(db, 10);
    renderWithApp(<BackupBanner />, { db });
    const remind = await screen.findByRole('button', { name: 'Remind me in 3 days' });
    vi.spyOn(db.settings, 'put').mockRejectedValueOnce(new Error('disk full'));
    fireEvent.click(remind);
    expect(
      await screen.findByText(/Could not postpone the backup reminder: disk full/),
    ).toBeTruthy();
    expect(screen.getByTestId('backup-banner')).toBeTruthy();
  });
});
