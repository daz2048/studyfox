import { useLiveQuery } from 'dexie-react-hooks';
import { Trans, useTranslation } from 'react-i18next';
import { Link, NavLink, useParams } from 'react-router-dom';
import { buttonClass } from '../../components/Button.tsx';
import { useDb } from '../../components/DbContext.tsx';
import { countsPerDeck } from '../../db/repositories/counts.ts';
import { listDecks } from '../../db/repositories/decks.ts';
import { listFolders } from '../../db/repositories/folders.ts';
import { useTick } from '../../lib/hooks.ts';
import { Mascot } from '../mascots/Mascot.tsx';
import { useDisplayName } from './name.ts';
import { StatsPanel, useHomeStats } from '../stats/StatsPanel.tsx';
import { loadProfileStats } from '../stats/stats.ts';
import { StudyDeckButton } from '../decks/DeckNavigation.tsx';
import { buildDeckTree, countsUnder, nodePath, studyPath } from '../decks/tree.ts';
import { ProgressShareButton } from '../social/ProgressShareButton.tsx';
import { formatNumber } from '../../lib/format.ts';

const TABS = [
  { slug: 'stats', to: '/profile' },
  { slug: 'decks', to: '/profile/decks' },
] as const;

const tabClass = ({ isActive }: { isActive: boolean }) =>
  `inline-flex items-center rounded-full px-4 py-1.5 text-sm font-semibold pointer-coarse:min-h-11 ${
    isActive
      ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
      : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
  }`;

/** Your own numbers and decks; there are no accounts, so this is about this browser's data only. */
export function ProfilePage() {
  const { t } = useTranslation('profile');
  const { tab } = useParams();
  const active = tab === 'decks' ? 'decks' : 'stats';
  const { short, custom } = useDisplayName();
  return (
    <div>
      <header className="mb-4 flex items-center gap-4">
        <Mascot size={72} />
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold break-words" data-testid="profile-title">
            {custom ? t('titleNamed', { name: short }) : t('title')}
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">{t('intro')}</p>
        </div>
      </header>
      <nav aria-label={t('tabs.label')} className="mb-6 flex gap-2">
        {TABS.map((tab) => (
          <NavLink key={tab.slug} to={tab.to} end className={tabClass}>
            {t(`tabs.${tab.slug}`)}
          </NavLink>
        ))}
      </nav>
      {active === 'stats' ? <ProfileStatsTab /> : <ProfileDecksTab />}
    </div>
  );
}

function Stat({ label, value, testId }: { label: string; value: string; testId: string }) {
  return (
    <div className="min-w-0 rounded-lg border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900">
      <dt className="text-xs text-slate-500 dark:text-slate-400">{label}</dt>
      <dd className="break-words text-2xl font-semibold" data-testid={testId}>
        {value}
      </dd>
    </div>
  );
}

function ProfileStatsTab() {
  const { t } = useTranslation('profile');
  const db = useDb();
  const tick = useTick(60_000);
  const stats = useLiveQuery(() => loadProfileStats(db, Date.now()), [db, tick]);
  const home = useHomeStats();
  if (!stats) return <p aria-busy="true">{t('stats.loading')}</p>;
  return (
    <section aria-labelledby="profile-stats-heading">
      <h2 id="profile-stats-heading" className="sr-only">
        {t('tabs.stats')}
      </h2>
      <dl className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-3">
        <Stat label={t('stats.streak')} value={String(stats.streak)} testId="profile-streak" />
        <Stat
          label={t('stats.bestStreak')}
          value={t('stats.days', { count: stats.bestStreak })}
          testId="profile-best-streak"
        />
        <Stat label={t('stats.level')} value={String(stats.level)} testId="profile-level" />
        <Stat label={t('stats.xp')} value={formatNumber(stats.xp)} testId="profile-xp" />
        <Stat label={t('stats.cards')} value={String(stats.cards)} testId="profile-cards" />
        <Stat label={t('stats.studied')} value={String(stats.studied)} testId="profile-studied" />
        <Stat label={t('stats.reviews')} value={String(stats.reviews)} testId="profile-reviews" />
        <Stat
          label={t('stats.retention')}
          value={
            stats.retention === null
              ? t('stats.none')
              : t('stats.percent', { percent: Math.round(stats.retention * 100) })
          }
          testId="profile-retention"
        />
      </dl>
      <div className="mb-6">
        <ProgressShareButton stats={stats} />
      </div>
      <StatsPanel stats={home} />
    </section>
  );
}

function ProfileDecksTab() {
  const { t } = useTranslation('profile');
  const db = useDb();
  const tick = useTick(60_000);
  const tree = useLiveQuery(
    async () => buildDeckTree(await listFolders(db), await listDecks(db)),
    [db],
  );
  const counts = useLiveQuery(() => countsPerDeck(db, Date.now()), [db, tick]);
  if (!tree) return <p aria-busy="true">{t('decks.loading')}</p>;
  if (tree.roots.length === 0) {
    return (
      <p className="rounded-lg border border-dashed border-slate-300 p-6 text-center dark:border-slate-700">
        <Trans
          t={t}
          i18nKey="decks.empty"
          components={{
            publicDecks: <Link className="underline" to="/public-decks" />,
            myDecks: <Link className="underline" to="/decks" />,
          }}
        />
      </p>
    );
  }
  return (
    <section aria-labelledby="profile-decks-heading">
      <h2 id="profile-decks-heading" className="sr-only">
        {t('tabs.decks')}
      </h2>
      <ul className="space-y-2">
        {tree.roots.map((node) => {
          const c = countsUnder(node, counts);
          const studied = c.total - c.unseen;
          return (
            <li
              key={node.id}
              data-testid="profile-deck"
              className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900"
            >
              <div className="min-w-0 flex-1">
                <Link
                  to={nodePath(node)}
                  className="inline-flex items-center font-medium hover:underline pointer-coarse:min-h-11"
                >
                  {node.title}
                </Link>
                <p className="text-xs text-slate-600 dark:text-slate-400">
                  {t('decks.summary', {
                    count: c.total,
                    percent: c.total > 0 ? Math.round((studied / c.total) * 100) : 0,
                  })}
                </p>
              </div>
              <StudyDeckButton size="sm" to={studyPath(node)} cards={c.total} title={node.title} />
            </li>
          );
        })}
      </ul>
      <p className="mt-4 text-sm">
        <Link className={buttonClass('ghost', 'sm')} to="/decks">
          {t('decks.manage')}
        </Link>
      </p>
    </section>
  );
}
