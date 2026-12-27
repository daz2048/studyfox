import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDeck, getSetting, setSetting, SETTING_KEYS } from '../src/db/index.ts';
import { deleteAllData } from '../src/db/repositories/counts.ts';
import { AppDb } from '../src/db/dexie.ts';
import {
  clearFolderFailure,
  createBackup,
  describeBackupFailure,
  parseBackupErrorRecord,
} from '../src/features/importExport/backup.ts';
import {
  BACKUP_FOLDER_CHANGED,
  BackupFolderError,
} from '../src/features/importExport/backupFolder.ts';
import { SEED_ID } from '../src/features/gems/rules.ts';
import {
  AUTO_INTERVAL_MS,
  AUTO_RETRY_DELAYS_MS,
  AUTO_SESSION_DELAY_MS,
  AUTO_START_DELAY_MS,
  AUTO_TICK_MS,
  DEFAULT_AUTO_BACKUP,
  createAutoBackup,
  intervalElapsed,
  loadAutoBackupSetting,
  normaliseAutoBackupSetting,
  saveAutoBackupSetting,
  startAutoBackup,
  watchContentChanges,
  type AutoBackupEnv,
  type AutoFolder,
  type Scheduler,
} from '../src/features/importExport/autoBackup.ts';
import { importBundle } from '../src/features/importExport/importBundle.ts';
import { STUDY_SESSION_ENDED } from '../src/lib/appEvents.ts';
import { freshDb, makeBundle, NOW, reviewLog } from './helpers.ts';
import { isManifest, memoryMedia, memorySink } from './memorySink.ts';

const MINUTE = 60_000;
const HOUR = 3_600_000;
const setting = (db: AppDb, key: string) => getSetting<unknown>(db, key, null);

/** A library with some cards, an in-memory backup folder and a clock the test moves by hand. */
async function setup() {
  const db = freshDb();
  await importBundle(db, await makeBundle());
  const { sink, files } = memorySink(memoryMedia().store);
  const clock = { now: NOW };
  const folder: { value: AutoFolder } = { value: { status: 'ready', sink } };
  const lost: number[] = [];
  const env: AutoBackupEnv = {
    now: () => clock.now,
    folder: async () => folder.value,
    permissionLost: () => void lost.push(clock.now),
  };
  return {
    db,
    sink,
    files,
    clock,
    folder,
    lost,
    env,
    /** A tab that has just opened: it knows nothing about earlier changes. */
    tab: () => createAutoBackup(db, env),
    sets: () => [...files.keys()].filter(isManifest).length,
    backUpNow: () => createBackup(db, { sink, reason: 'auto', now: clock.now }),
  };
}

describe('intervalElapsed', () => {
  it('is true once the interval has passed, and for a newest set dated far in the future', () => {
    const day = AUTO_INTERVAL_MS.day;
    expect(intervalElapsed(day - 1, day)).toBe(false);
    expect(intervalElapsed(day, day)).toBe(true);
    expect(intervalElapsed(-HOUR, day)).toBe(false);
    expect(intervalElapsed(-day, day)).toBe(true);
  });
});

describe('the automatic backup setting', () => {
  it('defaults to on and daily, ignores damaged values, and survives Delete all data', async () => {
    const db = freshDb();
    expect(await loadAutoBackupSetting(db)).toEqual(DEFAULT_AUTO_BACKUP);
    expect(normaliseAutoBackupSetting('junk')).toEqual(DEFAULT_AUTO_BACKUP);
    expect(normaliseAutoBackupSetting({ enabled: 'yes', interval: 'minute' })).toEqual(
      DEFAULT_AUTO_BACKUP,
    );
    expect(normaliseAutoBackupSetting({ enabled: false })).toEqual({
      enabled: false,
      interval: 'day',
    });

    await saveAutoBackupSetting(db, { enabled: false, interval: 'week' });
    expect(await loadAutoBackupSetting(db)).toEqual({ enabled: false, interval: 'week' });
    await deleteAllData(db);
    expect(await loadAutoBackupSetting(db)).toEqual({ enabled: false, interval: 'week' });
  });
});

describe('when an automatic backup is made', () => {
  it('backs up when the folder has no set yet, then waits for the interval', async () => {
    const t = await setup();
    const tab = t.tab();
    expect((await tab.run('start')).outcome).toBe('saved');
    expect(t.sets()).toBe(1);

    await createDeck(t.db, { title: 'More' });
    tab.changed();
    t.clock.now += HOUR;
    expect((await tab.run('timer')).outcome).toBe('not-due');
    expect(t.sets()).toBe(1);

    t.clock.now += 24 * HOUR;
    expect((await tab.run('timer')).outcome).toBe('saved');
    expect(t.sets()).toBe(2);
  });

  it('writes exactly one set when the app opens 25 hours after the last one', async () => {
    const t = await setup();
    await t.backUpNow();
    await createDeck(t.db, { title: 'Later' });
    t.clock.now = NOW + 25 * HOUR;

    expect((await t.tab().run('start')).outcome).toBe('saved');
    expect(t.sets()).toBe(2);
    expect((await t.tab().run('start')).outcome).toBe('not-due');
    expect(t.sets()).toBe(2);
  });

  it('writes nothing and only moves "last checked" when the data is the same', async () => {
    const t = await setup();
    await t.backUpNow();
    t.clock.now = NOW + 25 * HOUR;

    expect((await t.tab().run('start')).outcome).toBe('unchanged');
    expect(t.sets()).toBe(1);
    expect(await setting(t.db, SETTING_KEYS.backupLastCheckedAt)).toBe(NOW + 25 * HOUR);
    expect(await setting(t.db, SETTING_KEYS.backupLastVerifiedAt)).toBe(NOW);

    // The check counts: opening the app again an hour later does not read everything once more.
    t.clock.now += HOUR;
    expect((await t.tab().run('start')).outcome).toBe('not-due');
  });

  it('lets two tabs that open together write one set', async () => {
    const t = await setup();
    await t.backUpNow();
    await createDeck(t.db, { title: 'Later' });
    t.clock.now = NOW + 25 * HOUR;

    const outcomes = (await Promise.all([t.tab().run('start'), t.tab().run('start')])).map(
      (r) => r.outcome,
    );
    expect(outcomes.filter((o) => o === 'saved')).toHaveLength(1);
    expect(t.sets()).toBe(2);
  });

  it('only looks again after something changed in this tab', async () => {
    const t = await setup();
    const tab = t.tab();
    await tab.run('start');
    t.clock.now += 25 * HOUR;
    expect((await tab.run('timer')).outcome).toBe('not-due');
    expect(t.sets()).toBe(1);

    await createDeck(t.db, { title: 'Changed' });
    tab.changed();
    expect((await tab.run('timer')).outcome).toBe('saved');
  });

  it('backs up a changed link into a folder with no baseline set', async () => {
    const t = await setup();
    const tab = t.tab();
    await tab.run('start');

    const next = memorySink(memoryMedia().store);
    t.folder.value = { status: 'ready', sink: next.sink };
    tab.folderChanged();

    expect((await tab.run('timer')).outcome).toBe('saved');
    expect([...next.files.keys()].filter(isManifest)).toHaveLength(1);
    expect(t.sets()).toBe(1);
  });

  it('does not inherit another folder’s recent check time after linking a new folder', async () => {
    const t = await setup();
    const next = memorySink(memoryMedia().store);
    await createBackup(t.db, { sink: next.sink, reason: 'auto', now: NOW });
    await createDeck(t.db, { title: 'Only changed after the old set' });
    await setSetting(t.db, SETTING_KEYS.backupLastCheckedAt, NOW + 25 * HOUR);

    const tab = t.tab();
    t.folder.value = { status: 'ready', sink: next.sink };
    tab.folderChanged();
    t.clock.now = NOW + 25 * HOUR;

    expect((await tab.run('timer')).outcome).toBe('saved');
    expect([...next.files.keys()].filter(isManifest)).toHaveLength(2);
  });

  it('does not let another installation postpone this one’s interval', async () => {
    const t = await setup();
    const tab = t.tab();
    await t.backUpNow();
    await createDeck(t.db, { title: 'Current change' });
    tab.changed();

    const other = freshDb();
    await importBundle(other, await makeBundle());
    await setSetting(other, SETTING_KEYS.backupInstallId, 'another-installation');
    await createDeck(other, { title: 'Other change' });
    await createBackup(other, {
      sink: t.sink,
      reason: 'auto',
      now: NOW + 24 * HOUR,
    });

    t.clock.now = NOW + 25 * HOUR;
    expect((await tab.run('start')).outcome).toBe('saved');
    expect(t.sets()).toBe(3);
  });

  it('honours the chosen interval', async () => {
    const t = await setup();
    await saveAutoBackupSetting(t.db, { enabled: true, interval: 'hour' });
    const tab = t.tab();
    await tab.run('start');
    await createDeck(t.db, { title: 'Changed' });
    tab.changed();
    t.clock.now += 61 * MINUTE;
    expect((await tab.run('timer')).outcome).toBe('saved');

    await saveAutoBackupSetting(t.db, { enabled: true, interval: 'week' });
    await createDeck(t.db, { title: 'Changed again' });
    tab.changed();
    t.clock.now += 2 * 24 * HOUR;
    expect((await tab.run('timer')).outcome).toBe('not-due');
  });

  it('applies a new interval at once, in either direction', async () => {
    const t = await setup();
    await saveAutoBackupSetting(t.db, { enabled: true, interval: 'week' });
    const tab = t.tab();
    await tab.run('start');
    await createDeck(t.db, { title: 'Changed' });
    tab.changed();
    t.clock.now += 2 * HOUR;
    // Not due after two hours on a weekly interval: the next check is remembered for a week from the set.
    expect((await tab.run('timer')).outcome).toBe('not-due');

    await saveAutoBackupSetting(t.db, { enabled: true, interval: 'hour' });
    expect((await tab.run('timer')).outcome).toBe('saved');
    expect(t.sets()).toBe(2);

    await createDeck(t.db, { title: 'Changed again' });
    tab.changed();
    t.clock.now += 2 * HOUR;
    await saveAutoBackupSetting(t.db, { enabled: true, interval: 'week' });
    expect((await tab.run('timer')).outcome).toBe('not-due');
  });

  it('backs up after a study session without waiting for the interval, at most every five minutes', async () => {
    const t = await setup();
    const tab = t.tab();
    await tab.run('start');
    expect((await tab.run('session')).outcome).toBe('not-due');

    await t.db.reviewLogs.add(reviewLog('session-1', 'c1', 'd1'));
    tab.changed();
    t.clock.now += 6 * MINUTE;
    expect((await tab.run('session')).outcome).toBe('saved');
    expect(t.sets()).toBe(2);

    await t.db.reviewLogs.add(reviewLog('session-2', 'c1', 'd1'));
    tab.changed();
    t.clock.now += MINUTE;
    expect((await tab.run('session')).outcome).toBe('not-due');
    t.clock.now += 5 * MINUTE;
    expect((await tab.run('session')).outcome).toBe('saved');
    expect(t.sets()).toBe(3);
  });

  it('keeps the newest five automatic sets and every manual one', async () => {
    const t = await setup();
    await createBackup(t.db, { sink: t.sink, reason: 'manual', now: NOW });
    const tab = t.tab();
    for (let i = 1; i <= 8; i++) {
      await createDeck(t.db, { title: `Change ${i}` });
      tab.changed();
      t.clock.now += 10 * MINUTE;
      expect((await tab.run('session')).outcome).toBe('saved');
    }
    const kept = await Promise.all(
      [...t.files].filter(([name]) => isManifest(name)).map(([, text]) => JSON.parse(text)),
    );
    expect(kept.filter((m) => m.reason === 'manual')).toHaveLength(1);
    expect(kept.filter((m) => m.reason === 'auto')).toHaveLength(5);
  });
});

describe('when it does nothing', () => {
  it('stays off when switched off', async () => {
    const t = await setup();
    await saveAutoBackupSetting(t.db, { enabled: false, interval: 'day' });
    expect((await t.tab().run('start')).outcome).toBe('off');
    expect(t.files.size).toBe(0);
  });

  it.each([
    ['needs-permission', 'needs-permission'],
    ['unlinked', 'unavailable'],
    ['unsupported', 'unavailable'],
  ] as const)(
    'writes nothing and asks for nothing when the folder is %s',
    async (status, outcome) => {
      const t = await setup();
      t.folder.value = { status };
      expect((await t.tab().run('start')).outcome).toBe(outcome);
      expect(t.files.size).toBe(0);
      expect(t.lost).toEqual([]);
    },
  );

  it('never lets an empty library become the newest backup', async () => {
    const t = await setup();
    await t.backUpNow();
    await deleteAllData(t.db);
    t.clock.now += 25 * HOUR;

    expect((await t.tab().run('start')).outcome).toBe('empty');
    expect(t.sets()).toBe(1);

    const blank = await setup();
    await deleteAllData(blank.db);
    expect((await blank.tab().run('start')).outcome).toBe('empty');
    expect(blank.files.size).toBe(0);
  });

  it('ignores the initial gem seed but backs up settings and later gem activity', async () => {
    const seed = freshDb();
    await seed.gemLedger.add({
      id: SEED_ID,
      at: NOW,
      kind: 'grant',
      gems: 25,
      item: 'freeze',
      qty: 1,
    });
    const { sink, files } = memorySink(memoryMedia().store);
    let now = NOW;
    const env: AutoBackupEnv = {
      now: () => now,
      folder: async () => ({ status: 'ready', sink }),
      permissionLost: () => undefined,
    };
    expect((await createAutoBackup(seed, env).run('start')).outcome).toBe('empty');
    expect(files.size).toBe(0);

    await setSetting(seed, SETTING_KEYS.profileName, 'Julia');
    expect((await createAutoBackup(seed, env).run('start')).outcome).toBe('saved');

    await deleteAllData(seed);
    await seed.gemLedger.add({
      id: 'purchase-1',
      at: NOW,
      kind: 'purchase',
      gems: -5,
      item: 'hint',
      qty: 1,
    });
    now += 25 * HOUR;
    expect((await createAutoBackup(seed, env).run('start')).outcome).toBe('saved');
  });
});

describe('when the folder fails', () => {
  it('waits 1, 5 and 30 minutes, then stops, and keeps the reason', async () => {
    const t = await setup();
    const working = t.sink.write;
    t.sink.write = async () => {
      throw new Error('disk full');
    };
    const tab = t.tab();

    expect(await tab.run('start')).toMatchObject({ outcome: 'failed', retryInMs: 60_000 });
    expect(parseBackupErrorRecord(await setting(t.db, SETTING_KEYS.backupLastError))).toMatchObject(
      {
        message: 'disk full',
      },
    );
    t.clock.now += 30_000;
    expect((await tab.run('retry')).outcome).toBe('waiting');
    t.clock.now += 30_000;
    expect(await tab.run('retry')).toMatchObject({ outcome: 'failed', retryInMs: 5 * MINUTE });
    t.clock.now += 5 * MINUTE;
    expect(await tab.run('retry')).toMatchObject({ outcome: 'failed', retryInMs: 30 * MINUTE });
    t.clock.now += 30 * MINUTE;
    expect(await tab.run('retry')).toMatchObject({ outcome: 'failed', retryInMs: null });
    expect(AUTO_RETRY_DELAYS_MS).toEqual([MINUTE, 5 * MINUTE, 30 * MINUTE]);

    t.clock.now += 24 * HOUR;
    expect((await tab.run('timer')).outcome).toBe('stopped');
    expect(t.sets()).toBe(0);

    // A backup that works (here a manual one) clears the error, and automatic backups start over.
    t.sink.write = working;
    await t.backUpNow();
    expect(await setting(t.db, SETTING_KEYS.backupLastError)).toBeNull();
    await createDeck(t.db, { title: 'After the fix' });
    tab.changed();
    t.clock.now += 25 * HOUR;
    expect((await tab.run('timer')).outcome).toBe('saved');
  });

  it('starts over when the folder is linked again, without waiting', async () => {
    const t = await setup();
    const working = t.sink.write;
    t.sink.write = async () => {
      throw new Error('disk full');
    };
    const tab = t.tab();
    await tab.run('start');
    t.sink.write = working;
    expect((await tab.run('retry')).outcome).toBe('waiting');

    tab.folderChanged();
    expect((await tab.run('retry')).outcome).toBe('saved');
  });

  it('pauses instead of failing when permission is lost during a write', async () => {
    const t = await setup();
    const working = t.sink.write;
    t.sink.write = async () => {
      throw new BackupFolderError('permission', 'data');
    };
    const tab = t.tab();

    expect((await tab.run('start')).outcome).toBe('needs-permission');
    expect(t.lost).toEqual([NOW]);
    const record = parseBackupErrorRecord(await setting(t.db, SETTING_KEYS.backupLastError));
    expect(record?.folder).toEqual({ code: 'permission', name: 'data' });

    // Not a failure to back off from: the next pass goes ahead as soon as the folder works again.
    t.sink.write = working;
    expect((await tab.run('timer')).outcome).toBe('saved');
  });

  it('clears an earlier failure when a later backup finds nothing changed', async () => {
    const t = await setup();
    await t.backUpNow();
    await setSetting(t.db, SETTING_KEYS.backupLastError, { at: NOW, code: null, message: 'old' });
    expect(
      (await createBackup(t.db, { sink: t.sink, reason: 'auto', now: NOW + HOUR })).status,
    ).toBe('unchanged');
    expect(await setting(t.db, SETTING_KEYS.backupLastError)).toBeNull();
  });
});

describe('failures about the folder', () => {
  const record = (extra: object) => ({ at: NOW, code: null, message: 'm', ...extra });

  it('are forgotten when the folder is reconnected or another one is chosen, and other failures stay', async () => {
    const db = freshDb();
    for (const code of ['permission', 'missing'] as const) {
      await setSetting(
        db,
        SETTING_KEYS.backupLastError,
        record({ folder: { code, name: 'data' } }),
      );
      await clearFolderFailure(db);
      expect(await setting(db, SETTING_KEYS.backupLastError)).toBeNull();
    }

    const other = record({ message: 'disk full' });
    await setSetting(db, SETTING_KEYS.backupLastError, other);
    await clearFolderFailure(db);
    expect(await setting(db, SETTING_KEYS.backupLastError)).toEqual(other);
    await setSetting(db, SETTING_KEYS.backupLastError, 'junk');
    await clearFolderFailure(db);
    expect(await setting(db, SETTING_KEYS.backupLastError)).toBe('junk');
  });
});

describe('failure records', () => {
  it('describe the problem in plain language, whatever was stored', () => {
    expect(
      describeBackupFailure({
        at: 1,
        code: null,
        message: 'x',
        folder: { code: 'missing', name: 'data' },
      }),
    ).toContain('could not be found');
    expect(describeBackupFailure({ at: 1, code: 'checksum', message: 'x' })).toContain('read back');
    expect(describeBackupFailure({ at: 1, code: null, message: 'disk full' })).toBe('disk full');
    expect(parseBackupErrorRecord('junk')).toBeNull();
    expect(parseBackupErrorRecord({ at: 'x', message: 1 })).toBeNull();
    expect(parseBackupErrorRecord({ at: 1, code: 'nonsense', message: 'm' })).toEqual({
      at: 1,
      code: null,
      message: 'm',
    });
  });
});

describe('watching for changes', () => {
  it('reports writes to backed-up tables and exported settings, not backup progress', async () => {
    const db = freshDb();
    let changes = 0;
    const stop = watchContentChanges(db, () => {
      changes += 1;
    });
    await setSetting(db, 'backup.lastAttemptAt', 1);
    await importBundle(db, await makeBundle());
    await new Promise((resolve) => setTimeout(resolve, 20));
    const afterImport = changes;
    expect(afterImport).toBeGreaterThan(0);

    await setSetting(db, 'backup.lastAttemptAt', 2);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(changes).toBe(afterImport);

    await setSetting(db, SETTING_KEYS.profileName, 'Julia');
    await vi.waitFor(() => expect(changes).toBeGreaterThan(afterImport));
    const afterProfile = changes;

    await setSetting(db, SETTING_KEYS.backupLastCheckedAt, 3);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(changes).toBe(afterProfile);

    await createDeck(db, { title: 'New' });
    await vi.waitFor(() => expect(changes).toBeGreaterThan(afterProfile));

    stop();
    const stopped = changes;
    await createDeck(db, { title: 'Again' });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(changes).toBe(stopped);
  });
});

/** Timers moved by hand, so no test waits for real time or fakes `setTimeout`. */
function manualScheduler() {
  let now = 0;
  let nextId = 1;
  const timers = new Map<number, { at: number; run: () => void; every?: number }>();
  const api: Scheduler = {
    setTimeout: (run, ms) => {
      timers.set(nextId, { at: now + ms, run });
      return nextId++;
    },
    clearTimeout: (id) => void timers.delete(id as number),
    setInterval: (run, ms) => {
      timers.set(nextId, { at: now + ms, run, every: ms });
      return nextId++;
    },
    clearInterval: (id) => void timers.delete(id as number),
  };
  const advance = (ms: number, onTick?: (elapsed: number) => void) => {
    const end = now + ms;
    for (;;) {
      const next = [...timers.entries()]
        .filter(([, timer]) => timer.at <= end)
        .sort((a, b) => a[1].at - b[1].at)[0];
      if (!next) break;
      const [id, timer] = next;
      onTick?.(timer.at - now);
      now = timer.at;
      if (timer.every) timer.at += timer.every;
      else timers.delete(id);
      timer.run();
    }
    onTick?.(end - now);
    now = end;
  };
  return { api, advance, pending: () => timers.size };
}

const disposers: (() => void)[] = [];
afterEach(() => {
  for (const stop of disposers.splice(0)) stop();
  Reflect.deleteProperty(document, 'visibilityState');
});

const setVisibility = (state: 'visible' | 'hidden') => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
  document.dispatchEvent(new Event('visibilitychange'));
};

describe('starting automatic backups in a tab', () => {
  async function started() {
    const t = await setup();
    const clock = manualScheduler();
    // The test's clock and the scheduler move together.
    const step = (ms: number) => clock.advance(ms, (elapsed) => void (t.clock.now += elapsed));
    const stop = startAutoBackup(t.db, { env: t.env, scheduler: clock.api });
    disposers.push(stop);
    return { ...t, ...clock, step, stop };
  }

  it('checks shortly after the app opens', async () => {
    const t = await started();
    t.step(AUTO_START_DELAY_MS - 1);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(t.sets()).toBe(0);

    t.step(1);
    await vi.waitFor(() => expect(t.sets()).toBe(1));
  });

  it('checks every 15 minutes while the tab is visible, and not while it is hidden', async () => {
    const t = await started();
    t.step(AUTO_START_DELAY_MS);
    await vi.waitFor(() => expect(t.sets()).toBe(1));

    await createDeck(t.db, { title: 'Changed' });
    t.clock.now += 25 * HOUR;
    setVisibility('hidden');
    await vi.waitFor(() => expect(t.sets()).toBe(2));
    await createDeck(t.db, { title: 'Changed again' });
    t.clock.now += 25 * HOUR;
    t.advance(AUTO_TICK_MS);
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(t.sets()).toBe(2);

    setVisibility('visible');
    t.advance(AUTO_TICK_MS);
    await vi.waitFor(() => expect(t.sets()).toBe(3));
  });

  it('checks a new folder when another tab changed the link', async () => {
    const t = await started();
    t.step(AUTO_START_DELAY_MS);
    await vi.waitFor(() => expect(t.sets()).toBe(1));

    const next = memorySink(memoryMedia().store);
    t.folder.value = { status: 'ready', sink: next.sink };
    const otherTab = new AppDb(t.db.name);
    await setSetting(otherTab, SETTING_KEYS.backupFolder, { name: 'other-tab-folder' });
    otherTab.close();
    await new Promise((resolve) => setTimeout(resolve, 20));

    t.step(AUTO_TICK_MS);
    await vi.waitFor(() => expect([...next.files.keys()].filter(isManifest)).toHaveLength(1));
  });

  it('backs up shortly after a study session ends, once for several summaries in a row', async () => {
    const t = await started();
    t.step(AUTO_START_DELAY_MS);
    await vi.waitFor(() => expect(t.sets()).toBe(1));

    await t.db.reviewLogs.add(reviewLog('session-1', 'c1', 'd1'));
    t.clock.now += 6 * MINUTE;
    window.dispatchEvent(new Event(STUDY_SESSION_ENDED));
    t.step(AUTO_SESSION_DELAY_MS - 1000);
    window.dispatchEvent(new Event(STUDY_SESSION_ENDED));
    t.step(AUTO_SESSION_DELAY_MS - 1);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(t.sets()).toBe(1);

    t.step(1);
    await vi.waitFor(() => expect(t.sets()).toBe(2));
  });

  it('backs up a finished session at once when the tab is hidden before the wait is over', async () => {
    const t = await started();
    t.step(AUTO_START_DELAY_MS);
    await vi.waitFor(() => expect(t.sets()).toBe(1));

    await t.db.reviewLogs.add(reviewLog('session-1', 'c1', 'd1'));
    window.dispatchEvent(new Event(STUDY_SESSION_ENDED));
    t.clock.now += 6 * MINUTE;
    setVisibility('hidden');
    await vi.waitFor(() => expect(t.sets()).toBe(2));
  });

  it('retries after a failure on the schedule, and stops all timers when stopped', async () => {
    const t = await started();
    const working = t.sink.write;
    t.sink.write = async () => {
      throw new Error('disk full');
    };
    t.step(AUTO_START_DELAY_MS);
    await vi.waitFor(async () =>
      expect(await setting(t.db, SETTING_KEYS.backupLastError)).not.toBeNull(),
    );

    t.sink.write = working;
    t.step(MINUTE - 1);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(t.sets()).toBe(0);
    t.step(1);
    await vi.waitFor(() => expect(t.sets()).toBe(1));
    expect(await setting(t.db, SETTING_KEYS.backupLastError)).toBeNull();

    t.stop();
    expect(t.pending()).toBe(0);
    await createDeck(t.db, { title: 'After stopping' });
    window.dispatchEvent(new Event(STUDY_SESSION_ENDED));
    window.dispatchEvent(new Event(BACKUP_FOLDER_CHANGED));
    t.step(AUTO_TICK_MS * 4);
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(t.sets()).toBe(1);
  });
});
