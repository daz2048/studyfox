import type { StreakTier } from '../stats/streakTiers.ts';
import { GIZMO_PROFILE_SEED } from '../profile/gizmoSeed.ts';

/** The ledger id of the one-off starting grant: Julia's Gizmo coin balance and the free freeze a new streak gets. */
export const SEED_ID = 'seed';
export const SEED_GEMS = GIZMO_PROFILE_SEED.gems;
export const SEED_FREEZES = 1;

/** Extra gems the first time a day reaches each tier (Flame earns none: it is just "studied today"). */
export const TIER_BONUS: Partial<Record<StreakTier, number>> = {
  topaz: 5,
  sapphire: 10,
  amethyst: 20,
  pearl: 40,
};

export const POWER_UPS = ['freeze', 'repair', 'hint'] as const;
export type PowerUp = (typeof POWER_UPS)[number];

export interface Pack {
  qty: number;
  price: number;
}

export const PACKS: Record<PowerUp, readonly Pack[]> = {
  freeze: [
    { qty: 1, price: 200 },
    { qty: 5, price: 800 },
    { qty: 10, price: 1400 },
  ],
  repair: [
    { qty: 1, price: 300 },
    { qty: 5, price: 1000 },
    { qty: 10, price: 1700 },
  ],
  hint: [
    { qty: 5, price: 75 },
    { qty: 10, price: 125 },
    { qty: 25, price: 250 },
  ],
};

export const CHEST_PRICE = 1000;

export type QuestId = 'answers' | 'firstTryRun' | 'decks' | 'studyDays';

export interface QuestRule {
  id: QuestId;
  period: 'daily' | 'weekly';
  target: number;
  reward: number;
}

export const DAILY_QUESTS: readonly QuestRule[] = [
  { id: 'answers', period: 'daily', target: 25, reward: 10 },
  { id: 'firstTryRun', period: 'daily', target: 10, reward: 15 },
  { id: 'decks', period: 'daily', target: 2, reward: 10 },
];

export const WEEKLY_QUEST: QuestRule = { id: 'studyDays', period: 'weekly', target: 5, reward: 50 };

/** Paid once each time a streak run reaches the length. */
export const STREAK_MILESTONES: readonly { days: number; reward: number }[] = [
  { days: 7, reward: 50 },
  { days: 30, reward: 300 },
  { days: 100, reward: 1000 },
  { days: 365, reward: 3650 },
];
