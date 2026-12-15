import type { AppDb } from '../../db/dexie.ts';
import { getSetting, setSetting, SETTING_KEYS } from '../../db/repositories/settings.ts';
import type { GemLedgerRow } from '../../db/types.ts';
import { newId } from '../../lib/ids.ts';
import { addDays, dayKey, startOfDay } from '../../lib/time.ts';
import { LEGACY_GIZMO_GEMS } from '../profile/gizmoSeed.ts';
import { computeStreak, streakExtraDays } from '../stats/stats.ts';
import { loadStreakSeed, seedDays } from '../stats/streakSeed.ts';
import { COSMETICS, findCosmetic, mascotCosmetic } from './cosmetics.ts';
import {
  computeEarnings,
  dayActivity,
  questBoard,
  type Earnings,
  type QuestStatus,
} from './earn.ts';
import { summariseLedger, type LedgerSummary } from './ledger.ts';
import {
  CHEST_PRICE,
  PACKS,
  SEED_FREEZES,
  SEED_GEMS,
  SEED_ID,
  type Pack,
  type PowerUp,
} from './rules.ts';

export interface Wallet {
  balance: number;
  earned: Earnings;
  inventory: LedgerSummary['inventory'];
  owned: Set<string>;
  protectedDays: LedgerSummary['protectedDays'];
  quests: QuestStatus[];
  started: boolean;
}

const NO_EARNINGS: Earnings = { answers: 0, tierBonus: 0, quests: 0, total: 0 };

export async function loadWallet(db: AppDb, now: number, timeZone?: string): Promise<Wallet> {
  const ledger = summariseLedger(await db.gemLedger.toArray());
  const today = dayKey(now, timeZone);
  const [allTimes, seed] = await Promise.all([
    db.reviewLogs.orderBy('reviewedAt').keys() as Promise<number[]>,
    loadStreakSeed(db),
  ]);
  const extra = streakExtraDays(seed, ledger.protectedDays);
  const { streak } = computeStreak(allTimes, now, timeZone, extra);
  const base = {
    inventory: ledger.inventory,
    owned: ledger.owned,
    protectedDays: ledger.protectedDays,
  };
  if (ledger.seedAt === undefined) {
    return {
      ...base,
      balance: 0,
      earned: NO_EARNINGS,
      quests: questBoard(new Map(), today, streak),
      started: false,
    };
  }
  const sinceDay = dayKey(ledger.seedAt, timeZone);
  const logs = await db.reviewLogs
    .where('reviewedAt')
    .aboveOrEqual(startOfDay(sinceDay, timeZone))
    .toArray();
  const activity = dayActivity(logs, timeZone);
  const streakDays = new Set(extra);
  for (const t of allTimes) streakDays.add(dayKey(t, timeZone));
  const earned = computeEarnings(activity, streakDays, sinceDay);
  return {
    ...base,
    balance: earned.total + ledger.gems,
    earned,
    quests: questBoard(activity, today, streak),
    started: true,
  };
}

/** Tables every wallet change reads or writes, so a purchase sees the balance it pays from. */
const walletTables = (db: AppDb) => [db.gemLedger, db.reviewLogs, db.settings];

/** Writes the starting grant once; never again, even if every gem was spent. */
export async function ensureGemSeed(db: AppDb, now: number): Promise<boolean> {
  return db.transaction('rw', db.gemLedger, async () => {
    const existing = await db.gemLedger.get(SEED_ID);
    if (existing) {
      if (
        existing.kind === 'grant' &&
        existing.gems === LEGACY_GIZMO_GEMS &&
        existing.item === 'freeze' &&
        existing.qty === SEED_FREEZES
      ) {
        await db.gemLedger.put({ ...existing, gems: SEED_GEMS });
        return true;
      }
      return false;
    }
    await db.gemLedger.add({
      id: SEED_ID,
      at: now,
      kind: 'grant',
      gems: SEED_GEMS,
      item: 'freeze',
      qty: SEED_FREEZES,
    });
    return true;
  });
}

export type BuyResult = 'ok' | 'short' | 'owned' | 'unknown';

export async function buyPack(
  db: AppDb,
  item: PowerUp,
  pack: Pack,
  now: number,
  timeZone?: string,
): Promise<BuyResult> {
  if (!PACKS[item].some((p) => p.qty === pack.qty && p.price === pack.price)) return 'unknown';
  return db.transaction('rw', walletTables(db), async () => {
    if ((await loadWallet(db, now, timeZone)).balance < pack.price) return 'short';
    await db.gemLedger.add({
      id: newId(now),
      at: now,
      kind: 'purchase',
      gems: -pack.price,
      item,
      qty: pack.qty,
    });
    return 'ok';
  });
}

export async function buyCosmetic(
  db: AppDb,
  id: string,
  now: number,
  timeZone?: string,
): Promise<BuyResult> {
  const cosmetic = findCosmetic(id);
  if (!cosmetic) return 'unknown';
  return db.transaction('rw', walletTables(db), async () => {
    const wallet = await loadWallet(db, now, timeZone);
    if (wallet.owned.has(id)) return 'owned';
    if (wallet.balance < cosmetic.price) return 'short';
    await db.gemLedger.add({
      id: newId(now),
      at: now,
      kind: 'purchase',
      gems: -cosmetic.price,
      item: id,
      qty: 1,
    });
    return 'ok';
  });
}

/** Ledger `item` of a developer grant, so it stays recognisable in a backup. */
export const DEV_GRANT_ITEM = 'dev-grant';

/** Adds gems for testing (the Gems page's hidden developer panel). Recorded like any grant, never as earnings. */
export async function grantDevGems(db: AppDb, gems: number, now: number): Promise<void> {
  if (!Number.isInteger(gems) || gems <= 0) throw new RangeError('gems must be a positive integer');
  await db.gemLedger.add({ id: newId(now), at: now, kind: 'grant', gems, item: DEV_GRANT_ITEM });
}

/**
 * Keeps the mascot choice within what is owned. The first time mascots are locked, a locked one that was already
 * chosen is granted for free; after that, a locked choice (say, from an older backup) falls back to the default.
 */
export async function settleLockedMascot(db: AppDb, now: number): Promise<void> {
  await db.transaction('rw', db.gemLedger, db.settings, async () => {
    const settled =
      (await getSetting<unknown>(db, SETTING_KEYS.mascotLocksSettled, false)) === true;
    if (!settled) await setSetting(db, SETTING_KEYS.mascotLocksSettled, true);
    const choice = await getSetting<unknown>(db, SETTING_KEYS.mascot, undefined);
    const cosmetic = typeof choice === 'string' ? mascotCosmetic(choice) : undefined;
    if (!cosmetic) return;
    if (summariseLedger(await db.gemLedger.toArray()).owned.has(cosmetic.id)) return;
    if (!settled) {
      await db.gemLedger.add({
        id: newId(now),
        at: now,
        kind: 'grant',
        gems: 0,
        item: cosmetic.id,
        qty: 1,
      });
    } else {
      await db.settings.delete(SETTING_KEYS.mascot);
    }
  });
}

/** Uses one hint on a card; `false` when none are left. */
export async function spendHint(db: AppDb, cardId: string, now: number): Promise<boolean> {
  return db.transaction('rw', db.gemLedger, async () => {
    const { inventory } = summariseLedger(await db.gemLedger.toArray());
    if (inventory.hint <= 0) return false;
    await db.gemLedger.add({
      id: newId(now),
      at: now,
      kind: 'use',
      gems: 0,
      item: 'hint',
      qty: -1,
      cardId,
    });
    return true;
  });
}

/**
 * Covers the days missed since the streak was last active with freezes, but only when there are
 * enough for the whole gap: a freeze that cannot save the streak is never used up.
 */
export async function applyStreakFreezes(
  db: AppDb,
  now: number,
  timeZone?: string,
): Promise<number> {
  return db.transaction('rw', walletTables(db), async () => {
    const ledger = summariseLedger(await db.gemLedger.toArray());
    const [allTimes, seed] = await Promise.all([
      db.reviewLogs.orderBy('reviewedAt').keys() as Promise<number[]>,
      loadStreakSeed(db),
    ]);
    const active = streakExtraDays(seed, ledger.protectedDays);
    for (const t of allTimes) active.add(dayKey(t, timeZone));
    const today = dayKey(now, timeZone);
    const yesterday = addDays(today, -1);
    if (active.has(yesterday)) return 0;
    const last = [...active]
      .filter((d) => d < today)
      .sort()
      .at(-1);
    if (!last) return 0;
    const gap: string[] = [];
    for (let day = addDays(last, 1); day <= yesterday; day = addDays(day, 1)) {
      gap.push(day);
      if (gap.length > ledger.inventory.freeze) return 0;
    }
    await db.gemLedger.bulkAdd(
      gap.map((day) => ({
        id: `freeze:${day}`,
        at: now,
        kind: 'use' as const,
        gems: 0,
        item: 'freeze',
        qty: -1,
        day,
      })),
    );
    return gap.length;
  });
}

/** Uses a repair on a past day without reviews, so it counts for the streak again. */
export async function repairDay(
  db: AppDb,
  day: string,
  now: number,
  timeZone?: string,
): Promise<boolean> {
  return db.transaction('rw', walletTables(db), async () => {
    const ledger = summariseLedger(await db.gemLedger.toArray());
    if (ledger.inventory.repair <= 0 || day >= dayKey(now, timeZone)) return false;
    if (ledger.protectedDays.has(day) || seedDays(await loadStreakSeed(db)).has(day)) return false;
    const reviewed = await db.reviewLogs
      .where('reviewedAt')
      .between(startOfDay(day, timeZone), startOfDay(addDays(day, 1), timeZone), true, false)
      .count();
    if (reviewed > 0) return false;
    await db.gemLedger.add({
      id: `repair:${day}`,
      at: now,
      kind: 'use',
      gems: 0,
      item: 'repair',
      qty: -1,
      day,
    });
    return true;
  });
}

export type ChestPrize =
  | { kind: 'cosmetic'; id: string }
  | { kind: 'powerUp'; item: PowerUp; qty: number }
  | { kind: 'gems'; gems: number };

const CHEST_POOL: readonly [weight: number, prize: ChestPrize][] = [
  [3, { kind: 'powerUp', item: 'freeze', qty: 3 }],
  [2, { kind: 'powerUp', item: 'repair', qty: 2 }],
  [3, { kind: 'powerUp', item: 'hint', qty: 25 }],
  [3, { kind: 'gems', gems: 500 }],
  [2, { kind: 'gems', gems: 1500 }],
];
const COSMETIC_WEIGHT = 2;

/** Picks a prize; looks you already own are left out, so a chest never gives a duplicate. */
export function drawChestPrize(owned: ReadonlySet<string>, random: () => number): ChestPrize {
  const pool: [number, ChestPrize][] = [
    ...CHEST_POOL,
    ...COSMETICS.filter((c) => !owned.has(c.id)).map((c): [number, ChestPrize] => [
      COSMETIC_WEIGHT,
      { kind: 'cosmetic', id: c.id },
    ]),
  ];
  const total = pool.reduce((sum, [w]) => sum + w, 0);
  let pick = random() * total;
  for (const [weight, prize] of pool) {
    pick -= weight;
    if (pick < 0) return prize;
  }
  return (pool.at(-1) as [number, ChestPrize])[1];
}

export const cryptoRandom = () => (crypto.getRandomValues(new Uint32Array(1))[0] ?? 0) / 2 ** 32;

export async function openChest(
  db: AppDb,
  now: number,
  random: () => number = cryptoRandom,
  timeZone?: string,
): Promise<ChestPrize | 'short'> {
  return db.transaction('rw', walletTables(db), async () => {
    const wallet = await loadWallet(db, now, timeZone);
    if (wallet.balance < CHEST_PRICE) return 'short';
    const prize = drawChestPrize(wallet.owned, random);
    const row: GemLedgerRow = { id: newId(now), at: now, kind: 'chest', gems: -CHEST_PRICE };
    if (prize.kind === 'gems') row.gems += prize.gems;
    else if (prize.kind === 'powerUp') Object.assign(row, { item: prize.item, qty: prize.qty });
    else Object.assign(row, { item: prize.id, qty: 1 });
    await db.gemLedger.add(row);
    return prize;
  });
}

/** Whether an answer at `at` would be the card's first try of the day, the only kind that earns a gem. */
export async function isFirstTryToday(
  db: AppDb,
  cardId: string,
  at: number,
  timeZone?: string,
): Promise<boolean> {
  const from = startOfDay(dayKey(at, timeZone), timeZone);
  return (
    (await db.reviewLogs
      .where('cardId')
      .equals(cardId)
      .filter((l) => l.reviewedAt >= from)
      .count()) === 0
  );
}

export async function loadGemsEnabled(db: AppDb): Promise<boolean> {
  return (await getSetting<unknown>(db, SETTING_KEYS.gemsEnabled, true)) !== false;
}
