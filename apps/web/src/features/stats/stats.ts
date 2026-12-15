import type { AppDb } from '../../db/dexie.ts';
import { countsPerDeck } from '../../db/repositories/counts.ts';
import { countIntroducedSince, listReviewLogsSince } from '../../db/repositories/schedule.ts';
import type { ReviewLogRow } from '../../db/types.ts';
import { addDays, dayKey, startOfDay } from '../../lib/time.ts';
import { loadProtectedDays, type Protection } from '../gems/ledger.ts';
import { GIZMO_PROFILE_SEED } from '../profile/gizmoSeed.ts';
import { loadStudySettings } from '../settings/studySettings.ts';
import { loadStreakSeed, seedDays, type StreakSeed } from './streakSeed.ts';

export interface HeatmapDay {
  day: string;
  count: number;
}

export interface Retention {
  reviews: number;
  retained: number;
  /** 0..1, or `null` when there were no reviews of already-learned cards. */
  rate: number | null;
}

export interface HomeStats {
  dueNow: number;
  newAvailable: number;
  streak: number;
  reviewedToday: boolean;
  heatmap: HeatmapDay[];
  retentionByDeck: Map<string, Retention>;
  calendar: StreakDay[];
  reviewsToday: number;
}

export interface StreakDay {
  day: string;
  count: number;
  /** One of the starting streak days rather than a day with reviews. */
  seeded: boolean;
  /** A day without reviews kept in the streak by a freeze or a repair. */
  protection?: Protection;
  today: boolean;
  future: boolean;
}

/**
 * Consecutive days with at least one review, ending today. A streak that has not been extended yet
 * today is still alive if yesterday had a review. `seeded` days count like review days.
 */
export function computeStreak(
  reviewedAt: Iterable<number>,
  now: number,
  timeZone?: string,
  seeded: ReadonlySet<string> = new Set(),
): { streak: number; reviewedToday: boolean } {
  const days = new Set<string>(seeded);
  for (const t of reviewedAt) days.add(dayKey(t, timeZone));
  const today = dayKey(now, timeZone);
  const reviewedToday = days.has(today);
  let cursor = reviewedToday ? today : addDays(today, -1);
  let streak = 0;
  while (days.has(cursor)) {
    streak++;
    cursor = addDays(cursor, -1);
  }
  return { streak, reviewedToday };
}

/** Review counts for the last `days` calendar days, oldest first, zero-filled. */
export function heatmapDays(
  reviewedAt: Iterable<number>,
  now: number,
  days = 30,
  timeZone?: string,
): HeatmapDay[] {
  const counts = new Map<string, number>();
  for (const t of reviewedAt) {
    const key = dayKey(t, timeZone);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const today = dayKey(now, timeZone);
  return Array.from({ length: days }, (_, i) => {
    const day = addDays(today, i - (days - 1));
    return { day, count: counts.get(day) ?? 0 };
  });
}

/** Weekday of a day key, 0 = Sunday. */
const weekday = (key: string) => new Date(`${key}T00:00:00Z`).getUTCDay();

/**
 * Whole Sunday-to-Saturday weeks ending with the current one, oldest first. Days after today are
 * marked `future`; days in the seed that had no reviews are marked `seeded`.
 */
export function streakCalendar(
  reviewedAt: Iterable<number>,
  now: number,
  seeded: ReadonlySet<string>,
  weeks = 4,
  timeZone?: string,
  protectedDays: ReadonlyMap<string, Protection> = new Map(),
): StreakDay[] {
  const counts = new Map<string, number>();
  for (const t of reviewedAt) {
    const key = dayKey(t, timeZone);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const today = dayKey(now, timeZone);
  const end = addDays(today, 6 - weekday(today));
  return Array.from({ length: weeks * 7 }, (_, i) => {
    const day = addDays(end, i - (weeks * 7 - 1));
    const count = counts.get(day) ?? 0;
    const protection = count === 0 && !seeded.has(day) ? protectedDays.get(day) : undefined;
    return {
      day,
      count,
      seeded: count === 0 && seeded.has(day),
      ...(protection ? { protection } : {}),
      today: day === today,
      future: day > today,
    };
  });
}

/** Share of reviews of already-learned cards that were not "Again". First sightings don't count. */
export function retentionByDeck(logs: Iterable<ReviewLogRow>): Map<string, Retention> {
  const out = new Map<string, Retention>();
  for (const log of logs) {
    if (log.state === 0) continue;
    const r = out.get(log.deckId) ?? { reviews: 0, retained: 0, rate: null };
    r.reviews++;
    if (log.rating > 1) r.retained++;
    r.rate = r.retained / r.reviews;
    out.set(log.deckId, r);
  }
  return out;
}

const RETENTION_WINDOW_DAYS = 90;

/** Days that count for the streak without reviews: the starting days and days kept by a freeze or repair. */
export function streakExtraDays(
  seed: StreakSeed | undefined,
  kept: ReadonlyMap<string, Protection>,
): Set<string> {
  const days = seedDays(seed);
  for (const day of kept.keys()) days.add(day);
  return days;
}

/** The longest run of consecutive days with at least one review, ever. */
export function computeBestStreak(
  reviewedAt: Iterable<number>,
  timeZone?: string,
  seeded: ReadonlySet<string> = new Set(),
): number {
  const days = [...new Set([...[...reviewedAt].map((t) => dayKey(t, timeZone)), ...seeded])].sort();
  let best = 0;
  let run = 0;
  let previous: string | undefined;
  for (const day of days) {
    run = previous !== undefined && addDays(previous, 1) === day ? run + 1 : 1;
    best = Math.max(best, run);
    previous = day;
  }
  return best;
}

export interface ProfileStats {
  streak: number;
  bestStreak: number;
  /** Live Gizmo profile values captured with the source snapshot. */
  level: number;
  xp: number;
  /** Cards in decks that are not archived. */
  cards: number;
  /** Of those, cards studied at least once. */
  studied: number;
  reviews: number;
  /** Share of reviews of learned cards not marked Again in the last 90 days, or `null` without any. */
  retention: number | null;
}

export async function loadProfileStats(
  db: AppDb,
  now: number,
  timeZone?: string,
): Promise<ProfileStats> {
  const since = startOfDay(addDays(dayKey(now, timeZone), -(RETENTION_WINDOW_DAYS - 1)), timeZone);
  const [counts, decks, allReviewTimes, recentLogs, seed, kept] = await Promise.all([
    countsPerDeck(db, now),
    db.decks.toArray(),
    db.reviewLogs.orderBy('reviewedAt').keys() as Promise<number[]>,
    listReviewLogsSince(db, since),
    loadStreakSeed(db),
    loadProtectedDays(db),
  ]);
  const seeded = streakExtraDays(seed, kept);
  let cards = 0;
  let unseen = 0;
  for (const deck of decks) {
    if (deck.archivedAt !== undefined) continue;
    cards += counts.get(deck.id)?.total ?? 0;
    unseen += counts.get(deck.id)?.unseen ?? 0;
  }
  let reviewed = 0;
  let retained = 0;
  for (const r of retentionByDeck(recentLogs).values()) {
    reviewed += r.reviews;
    retained += r.retained;
  }
  return {
    streak: computeStreak(allReviewTimes, now, timeZone, seeded).streak,
    bestStreak: Math.max(computeBestStreak(allReviewTimes, timeZone, seeded), seed?.bestDays ?? 0),
    level: GIZMO_PROFILE_SEED.level,
    xp: GIZMO_PROFILE_SEED.xp,
    cards,
    studied: cards - unseen,
    reviews: GIZMO_PROFILE_SEED.totalReviews + allReviewTimes.length,
    retention: reviewed > 0 ? retained / reviewed : null,
  };
}

export async function loadHomeStats(db: AppDb, now: number, timeZone?: string): Promise<HomeStats> {
  const today = dayKey(now, timeZone);
  const since = startOfDay(addDays(today, -(RETENTION_WINDOW_DAYS - 1)), timeZone);
  const [settings, counts, decks, allReviewTimes, recentLogs, introducedToday, seed, kept] =
    await Promise.all([
      loadStudySettings(db),
      countsPerDeck(db, now),
      db.decks.toArray(),
      db.reviewLogs.orderBy('reviewedAt').keys() as Promise<number[]>,
      listReviewLogsSince(db, since),
      countIntroducedSince(db, startOfDay(today, timeZone)),
      loadStreakSeed(db),
      loadProtectedDays(db),
    ]);
  const seeded = seedDays(seed);

  let dueNow = 0;
  let unseen = 0;
  for (const deck of decks) {
    if (deck.archivedAt !== undefined) continue;
    const c = counts.get(deck.id);
    dueNow += c?.due ?? 0;
    unseen += c?.unseen ?? 0;
  }
  const { streak, reviewedToday } = computeStreak(
    allReviewTimes,
    now,
    timeZone,
    streakExtraDays(seed, kept),
  );
  const recentTimes = recentLogs.map((l) => l.reviewedAt);
  const calendar = streakCalendar(recentTimes, now, seeded, 4, timeZone, kept);
  return {
    dueNow,
    newAvailable: Math.min(unseen, Math.max(0, settings.newPerDay - introducedToday)),
    streak,
    reviewedToday,
    heatmap: heatmapDays(recentTimes, now, 30, timeZone),
    retentionByDeck: retentionByDeck(recentLogs),
    calendar,
    reviewsToday: calendar.find((d) => d.day === today)?.count ?? 0,
  };
}
