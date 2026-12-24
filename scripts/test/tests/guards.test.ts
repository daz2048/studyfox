import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { emptyBundle } from '@julia-studyfox/core';
import { stripComments } from '../guards/common.ts';
import { bundleProblems, dataValid, manifestProblems } from '../guards/data.ts';
import { bundleSize, noNetworkDist, remoteHosts, sizeFindings } from '../guards/dist.ts';
import { docsLinks, linkTargets } from '../guards/docs.ts';
import {
  forbiddenPaths,
  networkFindings,
  noNetworkSrc,
  preflight,
  privacyPaths,
  secretFindings,
  secrets,
} from '../guards/rules.ts';

// Violating examples are assembled at run time so this file does not trip the secrets guard itself.
const JWT = [
  'eyJ',
  'hbGciOiJIUzI1NiJ9',
  '.',
  'eyJzdWIiOiIxMjM0NTY3ODkwIn0',
  '.',
  'c2lnbmF0dXJlc2ln',
].join('');
const BEARER = `Bearer ${'abcdef0123456789'.repeat(2)}`;

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A throwaway git repository holding the given files, all staged. */
function repo(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'guard-'));
  dirs.push(root);
  execFileSync('git', ['init', '-q'], { cwd: root });
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  execFileSync('git', ['add', '-f', '-A'], { cwd: root });
  return root;
}

describe('guard.privacy-paths', () => {
  it('flags every private data directory, the browser profile and .env files', () => {
    const found = forbiddenPaths([
      'data/raw/run/1.json',
      'data/media/a.png',
      'data/pdf/deck.pdf',
      'data/.browser-profile/Cookies',
      'data/.run/state.json',
      '.env',
      '.env.local',
    ]);
    expect(found).toHaveLength(7);
  });

  it('allows tracked bundles, backups and .env.example', () => {
    expect(
      forbiddenPaths([
        'data/bundles/x.json',
        'data/backups/y.json',
        'data/README.md',
        '.env.example',
      ]),
    ).toEqual([]);
  });

  it('fails on a tracked file in a temporary repository and passes without it', async () => {
    expect(await privacyPaths(repo({ 'data/raw/1.json': '{}' }))).toHaveLength(1);
    expect(await privacyPaths(repo({ 'data/bundles/1.json': '{}' }))).toEqual([]);
  });
});

describe('guard.secrets', () => {
  it('flags tokens, cookies and keys without printing their values', () => {
    const text = [
      `const a = '${JWT}';`,
      `headers.set('x', '${BEARER}');`,
      `Set-${'Cook'}ie: session=abcdef0123456789`,
      `-----BEGIN ${'RSA'} PRIVATE KEY-----`,
      `const k = '${['AK', 'IA'].join('')}ABCDEFGHIJKLMNOP';`,
      `{"${'cook'}ies": [{"name": "s"}]}`,
    ].join('\n');
    const found = secretFindings('f.ts', text);
    expect(found).toHaveLength(6);
    expect(found.join('\n')).not.toContain('abcdef0123456789');
    expect(found.join('\n')).not.toContain(JWT);
  });

  it('allows a value only with the inline marker on its line or the line above', () => {
    expect(secretFindings('f.ts', `// guard:allow-secret\nconst a = '${JWT}';`)).toEqual([]);
    expect(secretFindings('f.ts', `const a = '${JWT}'; // guard:allow-secret`)).toEqual([]);
    expect(secretFindings('f.ts', `// guard:allow-secret\n\nconst a = '${JWT}';`)).toHaveLength(1);
  });

  it('ignores ordinary words such as cookie, token and author', () => {
    expect(
      secretFindings('f.ts', 'const cookie = 1; // a token, the author, Bearer of news'),
    ).toEqual([]);
  });

  it('fails on a temporary repository containing a token and ignores binary files', async () => {
    expect(await secrets(repo({ 'src/a.ts': `export const t = '${JWT}';` }))).toHaveLength(1);
    expect(await secrets(repo({ 'a.bin': `\0${JWT}` }))).toEqual([]);
  });
});

describe('guard.no-network-src', () => {
  it('flags fetch, XMLHttpRequest, WebSocket, EventSource, sendBeacon and remote imports', () => {
    const code = [
      'await fetch(url);',
      'new XMLHttpRequest();',
      'new WebSocket(u);',
      'new EventSource(u);',
      'navigator.sendBeacon(u, d);',
      "await import('https://cdn.example.test/x.js');",
    ].join('\n');
    expect(networkFindings('a.ts', code)).toHaveLength(6);
  });

  it('ignores comments, but still sees code after a regex literal that contains quotes', () => {
    expect(networkFindings('a.ts', '// we never fetch anything\n/* fetch */')).toEqual([]);
    const code = `const e = (s: string) => s.replace(/"/g, '&quot;');\nawait fetch(u);`;
    expect(networkFindings('a.ts', code).map((f) => f.split(':')[1])).toEqual(['2']);
  });

  it('keeps comment stripping line-for-line so reports point at the right line', () => {
    expect(stripComments('a /* x\ny */ b').split('\n')).toHaveLength(2);
  });

  it('fails on a temporary repository whose app source calls fetch', async () => {
    expect(await noNetworkSrc(repo({ 'apps/web/src/a.ts': 'fetch(u);' }))).toHaveLength(1);
    expect(await noNetworkSrc(repo({ 'apps/web/src/a.ts': 'export const a = 1;' }))).toEqual([]);
    expect(await noNetworkSrc(repo({ 'tools/x/src/a.ts': 'fetch(u);' }))).toEqual([]);
  });

  it('allows marked dev-service calls only in the exact local service module', () => {
    const source = '// guard:allow-dev-service\nfetch(serviceUrl);';
    expect(networkFindings('apps/web/src/features/service/useDevService.ts', source)).toEqual([]);
    expect(networkFindings('apps/web/src/other.ts', source)).toHaveLength(1);
  });

  it('allows the marked call only in the weather client module', () => {
    const source = '// guard:allow-weather\nfetch(url);';
    expect(networkFindings('apps/web/src/features/weather/http.ts', source)).toEqual([]);
    expect(networkFindings('apps/web/src/features/weather/openMeteo.ts', source)).toHaveLength(1);
  });

  it('watches the service worker and allows only its marked, same-origin call', async () => {
    const marked = '// guard:allow-sw-fetch\nconst network = (r) => fetch(r);';
    expect(networkFindings('apps/web/sw/sw.js', marked)).toEqual([]);
    expect(networkFindings('apps/web/sw/sw.js', 'fetch(r);')).toHaveLength(1);
    expect(networkFindings('apps/web/src/other.ts', marked)).toHaveLength(1);
    expect(await noNetworkSrc(repo({ 'apps/web/sw/sw.js': 'fetch(u);' }))).toHaveLength(1);
  });
});

describe('guard.no-network-dist and guard.bundle-size', () => {
  it('allows reviewed inert metadata and library URLs but not other hosts', () => {
    const js =
      'a="http://www.w3.org/2000/svg";b="https://react.dev/errors/1";' +
      'c="https://schema.org/WebApplication";d="https://daz2048.github.io/studyfox/";' +
      'e="https://evil.example.test/x?y=1"';
    expect(remoteHosts(js)).toEqual(['evil.example.test']);
  });

  it('reads the built files and asks for a build when dist is missing', async () => {
    const root = repo({ 'apps/web/dist/assets/a.js': 'load("https://cdn.example.test/a.js")' });
    expect(await noNetworkDist(root)).toEqual([expect.stringContaining('cdn.example.test')]);
    expect(await noNetworkDist(repo({ x: '' }))).toEqual([
      expect.stringContaining('npm run build'),
    ]);
  });

  it('fails above baseline plus tolerance and passes within it', () => {
    const baseline = { distJsCssBytes: 1000, tolerancePercent: 15 };
    expect(sizeFindings(1150, baseline)).toEqual([]);
    expect(sizeFindings(1151, baseline)).toHaveLength(1);
  });

  it('measures only JS and CSS in dist', async () => {
    const baseline = JSON.stringify({ distJsCssBytes: 10, tolerancePercent: 0 });
    const files = (js: string) => ({
      'scripts/test/baselines.json': baseline,
      'apps/web/dist/assets/a.js': js,
      'apps/web/dist/assets/b.png': 'x'.repeat(10_000),
    });
    expect(await bundleSize(repo(files('1234567890')))).toEqual([]);
    expect(await bundleSize(repo(files('12345678901')))).toHaveLength(1);
  });
});

describe('guard.docs-links', () => {
  it('finds inline and reference links outside code', () => {
    const md = ['[a](x.md) and `[b](no.md)`', '```', '[c](no.md)', '```', '[d]: y.md'].join('\n');
    expect(linkTargets(md).map((l) => l.target)).toEqual(['x.md', 'y.md']);
  });

  it('fails on a broken relative link and passes on good, external and anchor links', async () => {
    const files = {
      'README.md': '[ok](docs/a.md#top) [web](https://example.test) [here](#x) [dir](docs/)',
      'docs/a.md': '[up](../README.md)',
    };
    expect(await docsLinks(repo(files))).toEqual([]);
    expect(await docsLinks(repo({ ...files, 'docs/b.md': '[gone](missing.md)' }))).toEqual([
      'docs/b.md:1: broken link to missing.md',
    ]);
  });
});

describe('guard.data-valid', () => {
  const valid = JSON.stringify(emptyBundle('app-backup', 1));

  it('accepts a valid bundle', () => {
    expect(bundleProblems('b.json', valid)).toEqual([]);
  });

  it('rejects invalid JSON, a schema violation, an integrity error and a token', () => {
    expect(bundleProblems('b.json', '{')).toEqual(['b.json: not valid JSON']);
    expect(bundleProblems('b.json', '{"schema":"x"}').length).toBeGreaterThan(0);
    const orphan = {
      ...emptyBundle('app-backup', 1),
      schedule: [
        {
          cardId: 'nope',
          due: 1,
          state: 0,
          stability: 0,
          difficulty: 0,
          scheduledDays: 0,
          learningStep: 0,
          reps: 0,
          lapses: 0,
          lastReview: null,
        },
      ],
    };
    expect(bundleProblems('b.json', JSON.stringify(orphan))).toEqual([
      expect.stringContaining('unknown card'),
    ]);
    const leaky = {
      ...emptyBundle('app-backup', 1),
      decks: [{ id: 'd', title: JWT, createdAt: 1, updatedAt: 1 }],
    };
    expect(bundleProblems('b.json', JSON.stringify(leaky))).toContain('b.json: contains a jwt');
  });

  it('checks a backup manifest as a manifest, not as a bundle', async () => {
    const sha = 'a'.repeat(64);
    const manifest = JSON.stringify({
      schema: 'julia-studyfox/backup-manifest',
      version: 1,
      installId: 'install',
      createdAt: 1_700_000_000_000,
      reason: 'manual',
      appVersion: '0.0.0',
      bundle: { file: 'a.json', bytes: 1, sha256: sha, bundleVersion: 1 },
      contentHash: sha,
      counts: {
        folders: 0,
        decks: 0,
        cards: 0,
        schedule: 0,
        reviewLogs: 0,
        media: 0,
        deletions: 0,
      },
      verified: { at: 1_700_000_000_000, readBack: true, parsed: true, integrity: true },
    });
    expect(manifestProblems('m.json', manifest)).toEqual([]);
    expect(manifestProblems('m.json', '{')).toEqual(['m.json: not valid JSON']);
    expect(manifestProblems('m.json', '{"schema":"wrong"}').length).toBeGreaterThan(0);
    const leaky = JSON.stringify({ ...JSON.parse(manifest), note: JWT });
    expect(manifestProblems('m.json', leaky)).toEqual(['m.json: contains a jwt']);

    const files = { 'data/backups/a.json': valid, 'data/backups/a.manifest.json': manifest };
    expect(await dataValid(repo(files))).toEqual([]);
    const broken = { ...files, 'data/backups/a.manifest.json': '{"schema":"wrong"}' };
    expect((await dataValid(repo(broken))).join('\n')).toContain('data/backups/a.manifest.json');
  });

  it('checks tracked backups, app bundles and public catalog data', async () => {
    expect(await dataValid(repo({ 'README.md': 'x' }))).toEqual([]);
    expect(await dataValid(repo({ 'data/bundles/a.json': 'not json' }))).toHaveLength(1);
    expect(await dataValid(repo({ 'data/backups/a.json': valid }))).toEqual([]);
    expect(
      await dataValid(
        repo({
          'imports_gizmo_ai/catalog.json': '{"schema":"wrong"}',
        }),
      ),
    ).toHaveLength(1);
  });
});

describe('preflight', () => {
  it('passes in this checkout', async () => {
    expect(await preflight(new URL('../../..', import.meta.url).pathname)).toEqual([]);
  });
});
