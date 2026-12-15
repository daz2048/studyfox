import { join } from 'node:path';
import { launchContext } from '../browser.ts';
import type { GizmoConfig } from '../config.ts';
import { KillSwitch, KillSwitchError, checkRequest, type Throttle } from '../guard.ts';
import { collectDeckMediaUrls, mediaKey } from '../media/collect.ts';
import {
  downloadMedia,
  fsMediaStore,
  loadMediaIndex,
  mediaFileName,
  saveMediaIndex,
  type Fetcher,
} from '../media/download.ts';
import { loadRawRun } from '../normalize/raw.ts';
import { resolveRunId } from '../paths.ts';
import { urlPattern } from '../redact.ts';
import { liveCounter, type CommandEnv } from './shared.ts';

export interface MediaOptions {
  run: string;
  dryRun: boolean;
  throttle: Throttle;
}

function countBy<T>(items: T[], key: (item: T) => string): [string, number][] {
  const counts = new Map<string, number>();
  for (const item of items) counts.set(key(item), (counts.get(key(item)) ?? 0) + 1);
  return [...counts].sort();
}

export async function runMedia(
  env: CommandEnv,
  config: GizmoConfig,
  options: MediaOptions,
): Promise<void> {
  const runId = await resolveRunId(env.paths, options.run);
  const run = await loadRawRun(join(env.paths.rawDir, runId), runId);
  const found = collectDeckMediaUrls(run.responses, config);
  const allowed = found.filter((url) => checkRequest({ method: 'GET', url }, config).allowed);
  const refused = found.filter((url) => !allowed.includes(url));

  const index = await loadMediaIndex(env.paths.mediaIndexFile);
  const store = fsMediaStore(env.paths.mediaDir);
  const todo: string[] = [];
  for (const url of allowed) {
    const known = index[mediaKey(url)];
    if (!known || !(await store.exists(mediaFileName(known)))) todo.push(url);
  }

  console.log(`Run ${runId}: ${found.length} image URL(s) found.`);
  console.log(`  already downloaded: ${allowed.length - todo.length}`);
  console.log(`  to download:        ${todo.length}`);
  if (refused.length > 0) {
    console.log(`  not allowlisted:    ${refused.length} (never fetched)`);
    for (const [host, n] of countBy(refused, (url) => new URL(url).hostname)) {
      console.log(`      ${host} x${n}`);
    }
    console.log(
      "  If one is Gizmo's image host for YOUR content, add it: config set mediaHosts <host>",
    );
  }

  if (options.dryRun) {
    const patterns = countBy(todo, urlPattern);
    console.log('\nDry run: nothing downloaded. Would fetch (URL patterns):');
    for (const [pattern, n] of patterns.slice(0, 30)) console.log(`  ${pattern} x${n}`);
    if (patterns.length > 30) console.log(`  ... ${patterns.length - 30} more patterns`);
    return;
  }
  if (todo.length === 0) {
    console.log('Nothing to do.');
    return;
  }

  const killSwitch = new KillSwitch();
  killSwitch.onTrip((reason) =>
    console.error(`\n*** ${reason}\n*** Stopping: nothing more will be requested.`),
  );
  const context = await launchContext(env.paths, { strictGuard: false });
  // Redirects are not followed here: downloadMedia re-checks every hop against the allowlist.
  const fetcher: Fetcher = async (url) => {
    const response = await context.request.get(url, {
      maxRedirects: 0,
      failOnStatusCode: false,
      timeout: 30_000,
    });
    return { status: response.status(), headers: response.headers(), body: await response.body() };
  };

  const counter = liveCounter('images processed');
  try {
    const report = await env.debug.time('download media', () =>
      downloadMedia(todo, {
        fetcher,
        config,
        throttle: options.throttle,
        killSwitch,
        store,
        index,
        onIndexChange: (current) => saveMediaIndex(env.paths.mediaIndexFile, current),
        onProgress: (done, total, outcome) => counter(done, `${total} total, last: ${outcome}`),
      }),
    );
    if (process.stdout.isTTY) process.stdout.write('\n');
    console.log(
      `\nDownloaded ${report.downloaded}, skipped ${report.skipped}, failed ${report.failures.length}.`,
    );
    for (const failure of report.failures) console.log(`  FAILED ${failure.url}: ${failure.error}`);
    if (report.failures.length > 0) {
      process.exitCode = 1;
      console.log(
        'Failed images show up as missing media in "normalize"; re-run "media" to retry.',
      );
    }
  } catch (error) {
    await saveMediaIndex(env.paths.mediaIndexFile, index);
    if (!(error instanceof KillSwitchError)) throw error;
    process.exitCode = 2;
    console.log('Progress so far is saved; re-run "media" later to continue.');
  } finally {
    await context.close().catch(() => undefined);
  }
}
