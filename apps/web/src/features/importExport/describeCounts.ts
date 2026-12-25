import { currentLocale, i18n } from '../../i18n/index.ts';

/**
 * "2 decks and 3 cards" in the active language; with `skipZero`, a kind with no items is left out.
 * `images` is mentioned only when given and not zero.
 */
export function describeCounts(
  { decks, cards, images = 0 }: { decks: number; cards: number; images?: number },
  skipZero = false,
): string {
  const parts = [
    ...(skipZero && !decks ? [] : [i18n.t('importExport:counts.deck', { count: decks })]),
    ...(skipZero && !cards ? [] : [i18n.t('importExport:counts.card', { count: cards })]),
    ...(images > 0 ? [i18n.t('importExport:counts.image', { count: images })] : []),
  ];
  return new Intl.ListFormat(currentLocale(), { style: 'long', type: 'conjunction' }).format(parts);
}
