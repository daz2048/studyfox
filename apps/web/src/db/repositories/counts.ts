import type { AppDb } from '../dexie.ts';
import { listIntroducedSchedules, listDueSchedules } from './schedule.ts';
import { SETTINGS_KEPT_ON_DELETE } from './settings.ts';

export interface DeckCounts {
  total: number;
  /** Introduced cards whose due time has passed. */
  due: number;
  /** Cards that have never been studied. */
  unseen: number;
}

/** Per-deck counts from indexed queries only; cost grows with studied cards, not with history. */
export async function countsPerDeck(db: AppDb, now: number): Promise<Map<string, DeckCounts>> {
  const deckIds = (await db.decks.toCollection().primaryKeys()) as string[];
  const totals = await Promise.all(
    deckIds.map((id) => db.cards.where('deckId').equals(id).count()),
  );
  const out = new Map<string, DeckCounts>();
  deckIds.forEach((id, i) =>
    out.set(id, { total: totals[i] ?? 0, due: 0, unseen: totals[i] ?? 0 }),
  );

  const [introduced, due] = await Promise.all([
    listIntroducedSchedules(db),
    listDueSchedules(db, now),
  ]);
  const dueIds = new Set(due.map((s) => s.cardId));
  const cards = await db.cards.bulkGet(introduced.map((s) => s.cardId));
  for (const card of cards) {
    const counts = card && out.get(card.deckId);
    if (!counts) continue;
    counts.unseen -= 1;
    if (dueIds.has(card.id)) counts.due += 1;
  }
  return out;
}

export type TableCounts = Record<
  | 'folders'
  | 'decks'
  | 'cards'
  | 'schedule'
  | 'reviewLogs'
  | 'media'
  | 'mediaMissingBlob'
  | 'deletions',
  number
>;

export async function tableCounts(db: AppDb): Promise<TableCounts> {
  const [folders, decks, cards, schedule, reviewLogs, media, mediaMissingBlob, deletions] =
    await Promise.all([
      db.folders.count(),
      db.decks.count(),
      db.cards.count(),
      db.schedule.count(),
      db.reviewLogs.count(),
      db.media.count(),
      db.media.filter((m) => !m.blob).count(),
      db.deletions.count(),
    ]);
  return { folders, decks, cards, schedule, reviewLogs, media, mediaMissingBlob, deletions };
}

/** Wipes every table, including settings and import history, except the backup folder link and install id. */
export async function deleteAllData(db: AppDb): Promise<void> {
  await db.transaction('rw', db.allTables, async () => {
    await Promise.all(db.allTables.filter((t) => t !== db.settings).map((t) => t.clear()));
    await db.settings
      .where('key')
      .noneOf([...SETTINGS_KEPT_ON_DELETE])
      .delete();
  });
}
