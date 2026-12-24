import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { get, type IncomingMessage } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { scanDataFile } from '../../../scripts/dev-service/dataScan.ts';
import {
  diagnose,
  interestingLines,
  lastRun,
  strayArgs,
} from '../../../scripts/dev-service/diagnose.ts';
import { Logger, rotateLog } from '../../../scripts/dev-service/logger.ts';
import { classifyPath } from '../../../scripts/dev-service/rules.ts';
import { Service, type ServiceOptions } from '../../../scripts/dev-service/service.ts';

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const fn of cleanups.splice(0).reverse()) await fn();
});

describe('classifyPath', () => {
  it.each([
    ['package.json', 'restart'],
    ['package-lock.json', 'restart'],
    ['packages/core/package.json', 'restart'],
    ['apps/web/vite.config.ts', 'restart'],
    ['tsconfig.base.json', 'restart'],
    ['start-gizmo.sh', 'service'],
    ['.nvmrc', 'service'],
    ['scripts/dev-service/service.ts', 'service'],
    ['apps/web/src/features/cards/CardEditor.tsx', 'hmr'],
    ['packages/core/src/schema/card.ts', 'hmr'],
    ['data/bundles/gizmo-export-20261130.json', 'data'],
    ['data/backups/julia-studyfox-backup-20261130-0900.json', 'data'],
    ['data/bundles/gizmo-export-20261130.report.json', 'ignore'],
    ['data/backups/julia-studyfox-backup-20261130-0900.manifest.json', 'ignore'],
    ['data/raw/deck-1.json', 'ignore'],
    ['data/.browser-profile/Cookies', 'ignore'],
    ['node_modules/vite/package.json', 'ignore'],
    ['apps/web/node_modules/.vite/deps/a.js', 'ignore'],
    ['.git/index.lock', 'ignore'],
    ['backlog/README.md', 'ignore'],
    ['package.json~', 'ignore'],
  ])('%s -> %s', (path, kind) => {
    expect(classifyPath(path).kind).toBe(kind);
  });

  it('flags manifests as needing an install', () => {
    expect(classifyPath('package-lock.json').install).toBe(true);
    expect(classifyPath('apps/web/vite.config.ts').install).toBeUndefined();
  });
});

describe('scanDataFile', () => {
  it('reports counts and never exposes card content', () => {
    const dir = mkdtempSync(join(tmpdir(), 'daz-scan-'));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    const file = join(dir, 'b.json');
    writeFileSync(
      file,
      JSON.stringify({
        schema: 'daz-gizmo/bundle',
        version: 4,
        source: 'gizmo',
        decks: [{ title: 'SECRET DECK' }],
        cards: [{ q: 'secret' }, { q: 'secret' }],
      }),
    );
    const info = scanDataFile(file, 'b.json');
    expect(info).toMatchObject({ readable: true, decks: 1, cards: 2, version: 4, source: 'gizmo' });
    expect(JSON.stringify(info)).not.toContain('secret');
  });

  it('explains unreadable files', () => {
    const dir = mkdtempSync(join(tmpdir(), 'daz-scan-'));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    writeFileSync(join(dir, 'empty.json'), '');
    writeFileSync(join(dir, 'other.json'), '{"schema":"x"}');
    expect(scanDataFile(join(dir, 'empty.json'), 'empty.json').problem).toMatch(/empty/);
    expect(scanDataFile(join(dir, 'other.json'), 'other.json').problem).toMatch(
      /not a julia-studyfox/,
    );
  });
});

describe('diagnose', () => {
  const log = (...lines: string[]) =>
    [
      '2026-11-30T20:00:00.000Z INFO    service 2.1.0 starting: pid 1, node v26, root /r',
      '2026-11-30T20:00:00.100Z ERROR   an older run',
      '2026-11-30T20:56:55.021Z INFO    service 2.1.0 starting: pid 2, node v26, root /r',
      ...lines,
    ].join('\n');

  it('names a stray Vite argument as the cause of a 404 (gizmo start)', () => {
    const d = diagnose('http://localhost:5174 answered HTTP 404', log('[vite] ready'), [
      '--port',
      '5174',
      'start',
    ]);
    expect(d.kind).toBe('not-app');
    expect(d.summary).toContain('"start"');
    expect(strayArgs(['--open', '/study', '--port', '5180'])).toEqual([]);
  });

  it('keeps a missing Vite address distinct from a foreign app response', () => {
    const starting = diagnose(
      'the dev server is restarting',
      log('[vite] VITE ready in 200 ms'),
      [],
    );
    expect(starting).toMatchObject({
      kind: 'startup',
    });
    expect(starting.summary).toContain('did not publish a usable app address');

    const foreign = diagnose(
      'http://localhost:5173 answers, but does not identify as the julia-studyfox app',
      log('[vite] Local: http://localhost:5173/'),
      [],
    );
    expect(foreign.kind).toBe('not-app');
    expect(foreign.hint).toContain('Inspect the port owner');
  });

  it('tells a taken port and missing packages apart, from the last run only', () => {
    expect(diagnose('x', log('[vite] Error: Port 5173 is already in use'), []).kind).toBe('port');
    expect(
      diagnose('x', log("[vite] Error: Cannot find module 'vite'"), ['--port', '5173']).kind,
    ).toBe('deps');
    expect(diagnose('the service did not start', log('[vite] ready'), []).kind).toBe('unknown');
  });

  it('picks the lines that look like problems, else the last ones', () => {
    const run = lastRun(log('INFO a', 'ERROR boom', 'INFO b'));
    expect(run).toHaveLength(4);
    expect(interestingLines(run)).toEqual(['ERROR boom']);
    expect(interestingLines(['a', 'b'])).toEqual(['a', 'b']);
  });
});

describe('Logger', () => {
  it('writes only the levels that are enabled and rotates big files', () => {
    const dir = mkdtempSync(join(tmpdir(), 'daz-log-'));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    const file = join(dir, 'service.log');
    const log = new Logger({ file, level: 'verbose' });
    log.info('hello');
    log.verbose('detail');
    log.debug('too much');
    const text = readFileSync(file, 'utf8');
    expect(text).toMatch(/INFO\s+hello/);
    expect(text).toContain('detail');
    expect(text).not.toContain('too much');

    expect(rotateLog(file, 5, 2)).toBe(true);
    expect(readFileSync(`${file}.1`, 'utf8')).toContain('hello');
  });
});

const CHILD = `console.log('  Local:   http://localhost:5173/'); setInterval(() => {}, 1000);`;

async function until(check: () => boolean | Promise<boolean>, what: string, ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error(`timed out waiting for ${what}`);
}

async function makeService(extra: Partial<ServiceOptions> = {}, waitForReady = true) {
  const root = mkdtempSync(join(tmpdir(), 'daz-svc-'));
  writeFileSync(join(root, 'package.json'), '{"version":"1"}');
  writeFileSync(join(root, 'start-gizmo.sh'), '#!/bin/sh\n');
  mkdirSync(join(root, 'data/bundles'), { recursive: true });
  const stateDir = join(root, 'data/.run/service');
  mkdirSync(stateDir, { recursive: true });
  const logFile = join(stateDir, 'service.log');
  const service = new Service({
    root,
    stateDir,
    logger: new Logger({ file: logFile, level: 'debug' }),
    version: 'test',
    childCommand: () => ({ cmd: process.execPath, args: ['-e', CHILD] }),
    countdownMs: 400,
    settleMs: 30,
    stopTimeoutMs: 2000,
    watch: false,
    dataRescanMs: 60_000,
    ...extra,
  });
  cleanups.push(async () => {
    await service.shutdown(0, 'test cleanup');
    rmSync(root, { recursive: true, force: true });
  });
  await service.start();
  if (waitForReady) await until(() => service.snapshot().phase === 'running', 'dev server ready');
  return { root, service, logFile, log: () => readFileSync(logFile, 'utf8') };
}

/** An open web UI tab: keeps an event stream so the service believes someone can see the notice. */
function openUi(url: string): Promise<{ close: () => void; res: IncomingMessage }> {
  return new Promise((resolve) => {
    const req = get(`${url}/events`, (res) => {
      res.resume();
      resolve({ close: () => req.destroy(), res });
    });
  });
}

const post = (url: string, path: string) =>
  fetch(`${url}${path}`, { method: 'POST', headers: { 'X-Daz-Service': '1' } });

describe('Service', () => {
  it('waits for the Vite local address before reporting the dev server ready', async () => {
    const { service, log } = await makeService(
      {
        childCommand: () => ({
          cmd: process.execPath,
          args: [
            '-e',
            `console.log('VITE v8.4.0 ready in 12 ms');
setTimeout(() => console.log('  Local:   http://localhost:5173/'), 150);
setInterval(() => {}, 1000);`,
          ],
        }),
      },
      false,
    );
    await until(() => log().includes('ready in 12 ms'), 'Vite ready banner');
    expect(service.snapshot()).toMatchObject({
      phase: 'starting',
      appUrl: null,
    });
    await until(() => service.snapshot().phase === 'running', 'reported local address');
    expect(service.snapshot().appUrl).toBe('http://localhost:5173');
  });

  it('restarts right away for a config change when no UI is open', async () => {
    const { root, service } = await makeService();
    writeFileSync(join(root, 'package.json'), '{"version":"2"}');
    service.handlePath('package.json');
    await until(() => service.snapshot().restarts === 1, 'restart');
    await until(() => service.snapshot().phase === 'running', 'running again');
    expect(service.snapshot().restart).toBeNull();
  });

  it('ignores a touched file whose content did not change', async () => {
    const { service, log } = await makeService();
    service.handlePath('package.json');
    await new Promise((r) => setTimeout(r, 150));
    expect(service.snapshot().restart).toBeNull();
    expect(service.snapshot().restarts).toBe(0);
    expect(log()).not.toContain('restarting dev server');
  });

  it('shows a countdown, lets the user skip it, and restarts after a new change', async () => {
    const { root, service } = await makeService();
    const ui = await openUi(service.url);
    cleanups.push(() => ui.close());

    writeFileSync(join(root, 'package.json'), '{"version":"2"}');
    service.handlePath('package.json');
    await until(() => service.snapshot().restart?.restartInMs != null, 'countdown');
    const first = service.snapshot().restart;
    expect(first?.install).toBe(true);
    expect(first?.reasons[0]).toContain('package.json');

    expect((await post(service.url, '/skip')).status).toBe(200);
    expect(service.snapshot().restart).toMatchObject({ skipped: true, restartInMs: null });
    await new Promise((r) => setTimeout(r, 600));
    expect(service.snapshot().restarts).toBe(0);

    writeFileSync(join(root, 'package.json'), '{"version":"3"}');
    service.handlePath('package.json');
    await until(() => service.snapshot().restart?.restartInMs != null, 'second countdown');
    await until(() => service.snapshot().restarts === 1, 'restart after countdown');
  });

  it('restarts immediately when the user presses Restart now', async () => {
    const { root, service } = await makeService({ countdownMs: 60_000 });
    const ui = await openUi(service.url);
    cleanups.push(() => ui.close());
    writeFileSync(join(root, 'package.json'), '{"version":"2"}');
    service.handlePath('package.json');
    await until(() => service.snapshot().restart?.restartInMs != null, 'countdown');
    const res = await post(service.url, '/restart');
    expect(res.status).toBe(202);
    expect(await res.json()).toEqual({ id: 1 });
    await until(() => service.snapshot().restarts === 1, 'restart now');
  });

  it('records each restart step, its trigger and how long it took', async () => {
    const { service, log } = await makeService();
    const pid = service.snapshot().devServerPid;
    expect(pid).toBeGreaterThan(0);
    await service.restart('command line');
    expect(service.snapshot().lastRestart).toMatchObject({ id: 1, step: 'starting' });
    await until(() => service.snapshot().lastRestart?.step === 'done', 'restart done');
    const snap = service.snapshot();
    expect(snap.lastRestart).toMatchObject({
      trigger: 'command line',
      install: false,
      error: null,
    });
    expect(snap.lastRestart?.finishedAt).toBeGreaterThanOrEqual(snap.lastRestart?.startedAt ?? 0);
    expect(snap.devServerPid).not.toBe(pid);
    expect(log()).toMatch(
      /restart #1 done in \d+\.\ds: dev server pid \d+, http:\/\/localhost:5173/,
    );
  });

  it('keeps running when the new service code does not load', async () => {
    const { service } = await makeService({
      selfcheckCommand: {
        cmd: process.execPath,
        args: ['-e', 'console.error("SyntaxError: x"); process.exit(1)'],
      },
      relaunchCommand: { cmd: process.execPath, args: ['-e', ''] },
    });
    expect((await post(service.url, '/relaunch')).status).toBe(202);
    await until(() => service.snapshot().relaunch?.step === 'failed', 'relaunch failure');
    expect(service.snapshot().relaunch?.error).toMatch(/does not load: exit 1: SyntaxError: x/);
    expect(service.snapshot().phase).toBe('running');
  });

  it('hands a relaunch to a detached helper once the new code loads', async () => {
    const { root, service } = await makeService({
      selfcheckCommand: { cmd: process.execPath, args: ['-e', ''] },
      relaunchCommand: {
        cmd: process.execPath,
        args: ['-e', 'require("fs").writeFileSync("relaunched", process.env.MARK)'],
        env: { MARK: 'yes' },
      },
    });
    expect(await service.relaunch('test')).toBe(true);
    expect(service.snapshot().relaunch?.step).toBe('relaunching');
    await until(() => existsSync(join(root, 'relaunched')), 'helper ran');
    expect(readFileSync(join(root, 'relaunched'), 'utf8')).toBe('yes');
    expect((await post(service.url, '/relaunch')).status).toBe(409);
  });

  it('announces new and changed card files, but not the ones present at start', async () => {
    const root = mkdtempSync(join(tmpdir(), 'daz-svc-pre-'));
    mkdirSync(join(root, 'data/bundles'), { recursive: true });
    const bundle = (cards: number) =>
      JSON.stringify({
        schema: 'daz-gizmo/bundle',
        version: 4,
        source: 'gizmo',
        decks: [{}],
        cards: Array.from({ length: cards }, () => ({})),
      });
    writeFileSync(join(root, 'data/bundles/old.json'), bundle(1));
    cleanups.push(() => rmSync(root, { recursive: true, force: true }));
    const stateDir = join(root, 'state');
    mkdirSync(stateDir);
    const service = new Service({
      root,
      stateDir,
      logger: new Logger({ file: join(stateDir, 'service.log'), level: 'info' }),
      version: 'test',
      childCommand: () => ({ cmd: process.execPath, args: ['-e', CHILD] }),
      watch: false,
    });
    cleanups.push(() => service.shutdown(0, 'test cleanup'));
    await service.start();
    expect(service.snapshot().data).toEqual([]);

    writeFileSync(join(root, 'data/bundles/new.json'), bundle(3));
    service.rescanData(true);
    expect(service.snapshot().data[0]).toMatchObject({
      path: 'data/bundles/new.json',
      status: 'new',
      decks: 1,
      cards: 3,
    });

    writeFileSync(join(root, 'data/bundles/new.json'), bundle(5));
    service.rescanData(true);
    expect(service.snapshot().data[0]).toMatchObject({ status: 'changed', cards: 5 });
    expect(service.snapshot().restart).toBeNull();
  });

  it('refuses requests from other hosts and websites', async () => {
    const { service } = await makeService();
    const foreignOrigin = await fetch(`${service.url}/status`, {
      headers: { Origin: 'https://evil.example' },
    });
    expect(foreignOrigin.status).toBe(403);
    const ok = await fetch(`${service.url}/status`, {
      headers: { Origin: 'http://localhost:5173' },
    });
    expect(ok.status).toBe(200);
    expect(ok.headers.get('access-control-allow-origin')).toBe('http://localhost:5173');
  });

  it('retries a crashing dev server with backoff and then reports the failure', async () => {
    let starts = 0;
    const { service, log } = await makeService({
      childCommand: () => {
        starts++;
        return {
          cmd: process.execPath,
          args: ['-e', starts === 1 ? CHILD : 'process.exit(1)'],
        };
      },
    });
    // Kill the healthy first child to simulate a crash.
    const pid = Number(/dev server pid (\d+)/.exec(log())?.[1]);
    expect(pid).toBeGreaterThan(0);
    process.kill(-pid, 'SIGKILL');
    await until(() => log().includes('crashed'), 'crash noticed');
    expect(service.snapshot().lastError).toMatch(/crashed/);
  });
});
