/**
 * What a changed file means for the running service. Pure, so it is unit tested without a file system.
 * Paths are POSIX and relative to the repository root.
 */

export type ChangeKind =
  /** Vite cannot pick this up on its own: the dev server must restart (after `npm install` if `install`). */
  | 'restart'
  /** A card file the exporter or a backup dropped in data/: the app is told, nothing restarts. */
  | 'data'
  /** The supervisor itself changed: a service relaunch picks it up (web UI or `./start-gizmo.sh restart --service`). */
  | 'service'
  /** App source: Vite hot-reloads it. */
  | 'hmr'
  | 'ignore';

export type DataKind = 'bundle' | 'backup';

export interface Classification {
  kind: ChangeKind;
  /** Short human reason shown in logs and in the web UI; never contains file content. */
  reason?: string;
  install?: boolean;
  dataKind?: DataKind;
}

const IGNORED_SEGMENTS = new Set([
  'node_modules',
  'dist',
  '.git',
  'test-results',
  'playwright-report',
  'coverage',
  '.vite',
  '.smoke',
  '.idea',
]);
const IGNORED_DATA_DIRS = new Set(['raw', 'media', 'pdf', '.browser-profile', '.run']);
const EDITOR_NOISE =
  /(^|\/)(\.DS_Store|4913|\.#[^/]*|[^/]*~|[^/]*\.(swp|swx|tmp|log|tsbuildinfo))$/;

const MANIFEST = /^(package\.json|package-lock\.json|(apps|packages|tools)\/[^/]+\/package\.json)$/;
const BUILD_CONFIG =
  /^(tsconfig\.base\.json|apps\/web\/(vite\.config\.[cm]?[jt]s|tsconfig[^/]*\.json|postcss\.config\.[cm]?[jt]s|tailwind\.config\.[cm]?[jt]s|\.env[^/]*))$/;
const SERVICE_FILES = /^(start-gizmo\.sh|\.nvmrc|scripts\/dev-service\/.+)$/;
const HMR_SOURCES = /^(apps\/web\/(src|public)\/|packages\/[^/]+\/src\/)/;

export function classifyPath(path: string): Classification {
  const rel = path.replaceAll('\\', '/').replace(/^\.\//, '');
  const segments = rel.split('/');
  if (segments.some((s) => IGNORED_SEGMENTS.has(s)) || EDITOR_NOISE.test(rel)) {
    return { kind: 'ignore' };
  }
  if (segments[0] === 'data') {
    const dir = segments[1] ?? '';
    if (IGNORED_DATA_DIRS.has(dir)) return { kind: 'ignore' };
    // Reports and backup manifests sit next to the bundles they describe but are not bundles themselves.
    const isJson =
      segments.length === 3 &&
      rel.endsWith('.json') &&
      !rel.endsWith('.report.json') &&
      !rel.endsWith('.manifest.json');
    if (dir === 'bundles' && isJson) return { kind: 'data', dataKind: 'bundle' };
    if (dir === 'backups' && isJson) return { kind: 'data', dataKind: 'backup' };
    return { kind: 'ignore' };
  }
  if (MANIFEST.test(rel)) {
    return { kind: 'restart', install: true, reason: `dependencies changed (${rel})` };
  }
  if (BUILD_CONFIG.test(rel)) return { kind: 'restart', reason: `build config changed (${rel})` };
  if (SERVICE_FILES.test(rel)) {
    return { kind: 'service', reason: `service script or Node version changed (${rel})` };
  }
  if (HMR_SOURCES.test(rel)) return { kind: 'hmr' };
  return { kind: 'ignore' };
}

/** Paths whose content hash is tracked, so a touched-but-identical file never triggers a restart. */
export function isHashTracked(path: string): boolean {
  const { kind } = classifyPath(path);
  return kind === 'restart' || kind === 'service';
}
