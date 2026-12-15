import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { PublicDecksContent } from '../src/features/publicDecks/PublicDecksPage.tsx';
import type { PublicDeckEntry } from '../src/features/publicDecks/catalog.ts';
import { freshDb, makeBundle, NOW } from './helpers.ts';
import { renderWithApp } from './render.tsx';

describe('<PublicDecksContent>', () => {
  it('reviews a bundled import and only offers merge/overwrite, never replace all', async () => {
    const db = freshDb();
    const bundle = await makeBundle();
    bundle.folders[0] = {
      ...bundle.folders[0]!,
      origin: { source: 'gizmo', gizmoId: 'g-root', scrapedAt: NOW },
    };
    const entry: PublicDeckEntry = {
      gizmoId: 'g-root',
      title: 'Public Biology',
      cardCount: bundle.cards.length,
      snapshotId: '20261130-120000',
      scrapedAt: NOW,
      mediaCount: 1,
      load: async () => bundle,
    };
    renderWithApp(<PublicDecksContent entries={[entry]} />, { db });

    expect(screen.getByTestId('public-decks-last-sync').textContent).toMatch(
      /^Last synced with Gizmo: /,
    );
    fireEvent.click(await screen.findByRole('button', { name: /Review import/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Import public deck' });
    expect(within(dialog).queryByText('Replace everything')).toBeNull();
    const overwrite = await within(dialog).findByLabelText(/Overwrite matching decks and cards/);
    expect((overwrite as HTMLInputElement).checked).toBe(false);
    await waitFor(() =>
      expect(within(dialog).getByTestId('import-counts').textContent).toContain('8'),
    );

    fireEvent.click(within(dialog).getByRole('button', { name: 'Import' }));
    await waitFor(async () => expect(await db.cards.count()).toBe(8));
    expect(await db.decks.count()).toBe(2);
    expect(await db.media.count()).toBe(1);
    expect(await screen.findByText('Imported')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Review again/ }));
    const repeat = await screen.findByRole('dialog', { name: 'Import public deck' });
    await waitFor(() =>
      expect(within(repeat).getByTestId('import-counts').textContent).toContain('8'),
    );
    const cardsRow = within(repeat).getByText('Cards').closest('tr');
    expect(cardsRow?.querySelectorAll('td')[2]?.textContent).toBe('8');
    await db.decks.update('d1', { title: 'Local edit' });
    fireEvent.click(within(repeat).getByLabelText(/Overwrite matching decks and cards/));
    await waitFor(() => expect(cardsRow?.querySelectorAll('td')[1]?.textContent).toBe('8'));
    fireEvent.click(within(repeat).getByRole('button', { name: 'Import' }));
    await waitFor(async () => expect((await db.decks.get('d1'))?.title).toBe('Cells'));
    expect(await db.cards.count()).toBe(8);
  });

  it('offers an update when a newer catalog snapshot exists', async () => {
    const db = freshDb();
    const entry: PublicDeckEntry = {
      gizmoId: 'g-root',
      title: 'Public Biology',
      cardCount: 8,
      snapshotId: '20261130-120000',
      scrapedAt: NOW + 1,
      load: async () => {
        throw new Error('not loaded');
      },
    };
    await db.folders.add({
      id: 'f-root',
      name: 'Public Biology',
      position: 0,
      createdAt: NOW,
      updatedAt: NOW,
      origin: { source: 'gizmo', gizmoId: 'g-root', scrapedAt: NOW },
    });

    renderWithApp(<PublicDecksContent entries={[entry]} />, { db });
    expect(await screen.findByText('Update available')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Review update/ })).toBeTruthy();
  });
});
