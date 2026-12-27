/**
 * The single source of truth for what `npm run verify` and `npm run t` run.
 * Stage IDs are stable: they are what `--only`, `--from` and the logs use.
 */

export type Tier = 'static' | 'unit' | 'contract' | 'guard' | 'build' | 'browser' | 'script';
export type CiProfile = 'pr';

export interface Stage {
  id: string;
  title: string;
  /** argv, run without a shell; `node_modules/.bin` is on PATH. */
  command: string[];
  /** Relative to the repository root. */
  cwd?: string;
  env?: Record<string, string>;
  tier: Tier;
  estimateSec: number;
  ci: CiProfile[];
}

const BOTH: CiProfile[] = ['pr'];
const guard = (name: string) => ['tsx', 'scripts/test/guard.ts', name];
const noContracts = ['--exclude', 'tests/contracts/**'];

/** Stages of the `verify` profile, in run order. */
export const VERIFY_STAGES: Stage[] = [
  {
    id: 'preflight',
    title: 'Node matches .nvmrc and dependencies are installed',
    command: guard('preflight'),
    tier: 'guard',
    estimateSec: 1,
    ci: BOTH,
  },
  {
    id: 'static.format',
    title: 'prettier --check',
    command: ['prettier', '--check', '.'],
    tier: 'static',
    estimateSec: 1.4,
    ci: BOTH,
  },
  {
    id: 'static.lint',
    title: 'eslint',
    command: ['eslint', '.'],
    tier: 'static',
    estimateSec: 1.9,
    ci: BOTH,
  },
  {
    id: 'static.typecheck',
    title: 'tsc --noEmit in every workspace and in scripts/test',
    command: ['npm', 'run', 'typecheck'],
    tier: 'static',
    estimateSec: 4,
    ci: BOTH,
  },
  {
    id: 'static.docs-links',
    title: 'relative links in README, docs and diagrams resolve',
    command: guard('docs-links'),
    tier: 'static',
    estimateSec: 1,
    ci: BOTH,
  },
  {
    id: 'unit.core',
    title: 'packages/core unit tests',
    command: ['vitest', 'run', ...noContracts],
    cwd: 'packages/core',
    tier: 'unit',
    estimateSec: 1,
    ci: BOTH,
  },
  {
    id: 'unit.export',
    title: 'tools/gizmo-export unit tests (fakes only)',
    command: ['vitest', 'run', ...noContracts],
    cwd: 'tools/gizmo-export',
    tier: 'unit',
    estimateSec: 1,
    ci: BOTH,
  },
  {
    id: 'unit.web',
    title: 'apps/web unit tests, including start and scale',
    command: ['vitest', 'run', ...noContracts],
    cwd: 'apps/web',
    tier: 'unit',
    estimateSec: 12,
    ci: BOTH,
  },
  {
    id: 'unit.scripts',
    title: 'test runner and guard tests (each guard has a negative case)',
    command: ['vitest', 'run', '-c', 'scripts/test/vitest.config.ts'],
    tier: 'unit',
    estimateSec: 3,
    ci: BOTH,
  },
  {
    id: 'contract.bundle-schema',
    title: 'ExportBundle schema equals the snapshot; every older version migrates',
    command: ['vitest', 'run', 'tests/contracts'],
    cwd: 'packages/core',
    tier: 'contract',
    estimateSec: 1,
    ci: BOTH,
  },
  {
    id: 'contract.dexie-upgrade',
    title: 'every Dexie version upgrades from the one before it without losing data',
    command: ['vitest', 'run', 'tests/contracts/dexie-upgrade.test.ts'],
    cwd: 'apps/web',
    tier: 'contract',
    estimateSec: 2,
    ci: BOTH,
  },
  {
    id: 'contract.i18n',
    title:
      'every language file is a subset of English with the same placeholders and plural forms; gaps are listed',
    command: ['vitest', 'run', 'tests/contracts/i18n.test.ts'],
    cwd: 'apps/web',
    tier: 'contract',
    estimateSec: 2,
    ci: BOTH,
  },
  {
    id: 'guard.privacy-paths',
    title: 'no private data directory is tracked by git',
    command: guard('privacy-paths'),
    tier: 'guard',
    estimateSec: 1,
    ci: BOTH,
  },
  {
    id: 'guard.secrets',
    title: 'tracked text files contain no tokens, cookies or keys',
    command: guard('secrets'),
    tier: 'guard',
    estimateSec: 1,
    ci: BOTH,
  },
  {
    id: 'guard.data-valid',
    title: 'tracked bundles and backups parse and carry no secret-looking values',
    command: guard('data-valid'),
    tier: 'guard',
    estimateSec: 1,
    ci: BOTH,
  },
  {
    id: 'guard.no-network-src',
    title: 'app and core sources make no network calls',
    command: guard('no-network-src'),
    tier: 'guard',
    estimateSec: 1,
    ci: BOTH,
  },
  {
    id: 'build.app',
    title: 'production build of the web app',
    command: ['npm', 'run', 'build'],
    tier: 'build',
    estimateSec: 2.5,
    ci: BOTH,
  },
  {
    id: 'guard.no-network-dist',
    title: 'the built app references no unexpected remote host',
    command: guard('no-network-dist'),
    tier: 'guard',
    estimateSec: 1,
    ci: BOTH,
  },
  {
    id: 'guard.bundle-size',
    title: 'built JS and CSS stay within the size baseline plus tolerance',
    command: guard('bundle-size'),
    tier: 'guard',
    estimateSec: 1,
    ci: BOTH,
  },
];

/** The full pre-PR smoke profile. Verify remains the faster required PR gate. */
export const SMOKE_STAGES: Stage[] = [
  ...VERIFY_STAGES,
  {
    id: 'coverage.web',
    title: 'web source coverage stays above the measured regression floor',
    command: [
      'vitest',
      'run',
      '--coverage',
      '--coverage.provider=v8',
      '--coverage.reporter=json-summary',
      '--coverage.reportsDirectory=../../.smoke/coverage-web',
      '--exclude=tests/contracts/**',
      '--coverage.include=src/**/*.{ts,tsx}',
      '--coverage.thresholds.lines=77',
      '--coverage.thresholds.statements=76',
      '--coverage.thresholds.functions=73',
      '--coverage.thresholds.branches=69',
    ],
    cwd: 'apps/web',
    tier: 'unit',
    estimateSec: 60,
    ci: [],
  },
  {
    id: 'browser.e2e',
    title: 'production-preview e2e in Chromium, mobile, Firefox and WebKit',
    command: ['playwright', 'test'],
    cwd: 'apps/web',
    env: { E2E_TARGET: 'preview', E2E_BROWSERS: 'cross' },
    tier: 'browser',
    estimateSec: 150,
    ci: [],
  },
  {
    id: 'script.start',
    title: './start-gizmo.sh boots on an isolated port and serves the app',
    command: ['tsx', 'scripts/test/start-smoke.ts'],
    tier: 'script',
    estimateSec: 20,
    ci: [],
  },
];

export interface Workspace {
  name: string;
  dir: string;
  /** Has a Vitest suite that `npm run t` can run. */
  unit: boolean;
}

export const WORKSPACES: Workspace[] = [
  { name: 'core', dir: 'packages/core', unit: true },
  { name: 'export', dir: 'tools/gizmo-export', unit: true },
  { name: 'web', dir: 'apps/web', unit: true },
  { name: 'scripts', dir: 'scripts/test', unit: true },
];

/** Slow test files (paths relative to the repository root): left out of `fast`, run by their area and by `verify`. */
export const SLOW_TESTS = ['apps/web/tests/start.test.ts', 'apps/web/tests/scale.test.ts'];

export interface Area {
  /** Source paths (files or directories) that belong to this area. */
  source: string[];
  /** Unit test files, relative to the repository root. */
  unit: string[];
  /** Other areas whose unit tests also run, because they render or call this one. */
  alsoRun?: string[];
  /** Playwright specs in apps/web/e2e (without `.spec.ts`). */
  e2e: string[];
}

const web = (...names: string[]) => names.map((n) => `apps/web/tests/${n}`);

/** `unit` entries without an extension match `.test.ts` or `.test.tsx`; see `resolveAreaTests`. */
export const AREAS: Record<string, Area> = {
  core: {
    source: ['packages/core/src'],
    unit: ['packages/core/tests'],
    alsoRun: ['*'],
    e2e: ['*'],
  },
  export: {
    source: ['tools/gizmo-export/src', 'tools/gizmo-export/fixtures'],
    unit: ['tools/gizmo-export/tests'],
    e2e: [],
  },
  db: {
    source: ['apps/web/src/db'],
    unit: web('db', 'persist', 'scale', 'contracts/dexie-upgrade'),
    alsoRun: ['import-export', 'study', 'stats', 'search', 'mascots', 'history'],
    e2e: ['deletion-safety', 'migration', 'persistence', 'scale'],
  },
  'import-export': {
    source: [
      'apps/web/src/features/importExport',
      'apps/web/src/features/publicDecks',
      'packages/core/src/importing',
      'apps/web/src/lib/ankiHtml.ts',
    ],
    unit: web(
      'importExport',
      'backupBanner',
      'backupSet',
      'safetyCopies',
      'backupFolder',
      'backupFolderUi',
      'backupImages',
      'autoBackup',
      'publicDecks',
      'importFormats',
      'exportFormats',
    ),
    alsoRun: ['mascots'],
    e2e: [
      'roundtrip',
      'backup-folder',
      'import-edge',
      'local-images',
      'public-catalog',
      'import-formats',
      'scale',
      'auto-backup',
    ],
  },
  study: {
    source: ['apps/web/src/features/study'],
    unit: web('study', 'studySession'),
    alsoRun: ['history'],
    e2e: ['roundtrip', 'study-keyboard', 'mobile'],
  },
  history: {
    source: ['apps/web/src/features/history'],
    unit: web('history', 'historyPage'),
    e2e: ['history', 'mobile'],
  },
  cards: {
    source: ['apps/web/src/features/cards', 'apps/web/src/features/decks'],
    unit: web('editing', 'cardEditor', 'deckPages'),
    alsoRun: ['search'],
    e2e: ['roundtrip', 'first-run', 'deck-tree'],
  },
  mascots: {
    source: ['apps/web/src/features/mascots', 'mascots'],
    unit: web('mascots'),
    e2e: ['mascots'],
  },
  sounds: {
    source: ['apps/web/src/features/sounds', 'sounds'],
    unit: web('sounds'),
    e2e: ['shell'],
  },
  profile: {
    source: ['apps/web/src/features/profile'],
    unit: web('profileName'),
    e2e: ['profile-name'],
  },
  search: {
    source: ['apps/web/src/features/search'],
    unit: web('search', 'searchPage', 'quickSearch'),
    e2e: ['search', 'scale'],
  },
  stats: {
    source: ['apps/web/src/features/stats', 'apps/web/src/features/profile'],
    unit: web('stats'),
    e2e: ['study-keyboard', 'deck-tree', 'streak'],
  },
  gems: {
    source: ['apps/web/src/features/gems', 'apps/web/src/features/study/hints.ts'],
    unit: web('gems', 'studySession'),
    e2e: ['gems', 'streak'],
  },
  content: {
    source: ['apps/web/src/lib/markdown.ts', 'apps/web/src/components/Markdown.tsx'],
    unit: web('markdown', 'markdownComponent'),
    alsoRun: ['cards', 'study', 'search'],
    e2e: ['local-images', 'security'],
  },
  shell: {
    source: [
      'apps/web/src/components',
      'apps/web/src/routes.tsx',
      'apps/web/src/features/settings',
      'apps/web/src/features/theme',
      'apps/web/src/features/appearance',
      'apps/web/src/features/scenery',
      'apps/web/src/features/weather',
      'apps/web/src/styles',
      'apps/web/src/features/comingSoon',
      'apps/web/src/features/home',
      'apps/web/src/HomePage.tsx',
      'apps/web/src/lib/project.ts',
      'apps/web/src/features/releases',
      'CHANGELOG.md',
    ],
    unit: web(
      'errorBoundary',
      'theme',
      'appearance',
      'scenery',
      'weather',
      'comingSoon',
      'recentDecks',
      'releaseNotes',
    ),
    alsoRun: ['search'],
    e2e: ['roundtrip', 'first-run', 'shell', 'mobile', 'weather', 'search'],
  },
  i18n: {
    source: ['apps/web/src/i18n', 'apps/web/src/features/language'],
    unit: web('language', 'contracts/i18n'),
    alsoRun: ['*'],
    e2e: ['i18n'],
  },
  pages: {
    source: [
      'apps/web/vite.config.ts',
      'apps/web/index.html',
      'apps/web/public',
      'apps/web/sw',
      'apps/web/src/features/pwa',
      'docs/deploy',
    ],
    unit: web('serviceWorker'),
    e2e: ['pages', 'mobile'],
  },
  start: {
    source: [
      'start-gizmo.sh',
      'bootstrap',
      'scripts/lib',
      'scripts/bootstrap',
      'scripts/dev-service',
      'apps/web/src/features/service',
      'apps/web/src/components/AppShell.tsx',
    ],
    unit: web('start', 'devService', 'serviceBanner', 'bootstrapAlias'),
    e2e: [],
  },
  scripts: {
    source: ['scripts/test'],
    unit: ['scripts/test/tests'],
    e2e: [],
  },
  'e2e-harness': {
    source: [
      'apps/web/e2e/support',
      'apps/web/playwright.config.ts',
      'apps/web/playwright.preflight.ts',
    ],
    unit: web('playwrightPreflight'),
    e2e: [
      'harness',
      'roundtrip',
      'first-run',
      'study-keyboard',
      'import-edge',
      'security',
      'migration',
      'shell',
      'pages',
      'mobile',
      'deletion-safety',
      'local-images',
      'deck-tree',
      'persistence',
      'rescue-to-app',
      'a11y',
    ],
  },
};
