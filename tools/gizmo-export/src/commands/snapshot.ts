import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import type { GizmoConfig } from '../config.ts';
import {
  diffSnapshots,
  listSnapshotIds,
  readSnapshotManifest,
  snapshotDir,
  verifySnapshot,
  writeSnapshot,
} from '../imports/snapshot.ts';
import { snapshotRecordsFromResponses } from '../normalize/mappers/gizmo-v1.ts';
import { collectDeckMediaUrls, mediaKey } from '../media/collect.ts';
import { loadMediaIndex, mediaFileName } from '../media/download.ts';
import { loadRawRun } from '../normalize/raw.ts';
import { resolveRunId } from '../paths.ts';
import { redactUrl } from '../redact.ts';
import { CliError, type CommandEnv } from './shared.ts';

export interface SnapshotCreateOptions {
  run: string;
  out?: string;
  previous?: string;
  rootIds: string[];
}

export interface SnapshotDiffOptions {
  previous: string;
  current: string;
  out?: string;
  importsDir?: string;
}

function resolveSnapshotId(ids: string[], requested: string): string {
  if (requested !== 'latest') return requested;
  const last = ids[ids.length - 1];
  if (!last) throw new CliError(`No snapshots found. Run "snapshot create" first.`);
  return last;
}

export async function runSnapshotCreate(
  env: CommandEnv,
  options: SnapshotCreateOptions,
  config: GizmoConfig = { apiHosts: [], mediaHosts: [] },
): Promise<void> {
  const importsDir = resolve(options.out ?? env.paths.importsDir);
  const runId = await resolveRunId(env.paths, options.run);
  const run = await loadRawRun(join(env.paths.rawDir, runId), runId);
  const records = snapshotRecordsFromResponses(run.responses);
  const mediaIndex = await loadMediaIndex(env.paths.mediaIndexFile);
  const mediaIds = new Set<string>();
  for (const url of collectDeckMediaUrls(run.responses, config)) {
    const entry = mediaIndex[mediaKey(url)];
    if (!entry) {
      throw new CliError(`Run references media that has not been downloaded: ${redactUrl(url)}`);
    }
    if (mediaIds.has(entry.sha256)) continue;
    mediaIds.add(entry.sha256);
    const file = mediaFileName(entry);
    const binary = await readFile(join(env.paths.mediaDir, file));
    records.push({
      kind: 'media',
      gizmoId: entry.sha256,
      rootGizmoId: 'shared',
      endpoint: mediaKey(url),
      binary,
      extension: file.split('.').at(-1) as string,
    });
  }
  if (records.length === 0) {
    throw new CliError('No deck-owned Gizmo source records were recognised in this raw run.');
  }

  const rootIds =
    options.rootIds.length > 0
      ? options.rootIds
      : records
          .filter(
            (record) =>
              record.kind === 'deck' &&
              (!record.parentGizmoId || record.parentGizmoId === record.gizmoId),
          )
          .map((record) => record.gizmoId);
  if (rootIds.length === 0) throw new CliError('Could not determine the owned root deck ids.');

  const existing = await listSnapshotIds(importsDir);
  const previousSnapshotId =
    options.previous === undefined
      ? existing[existing.length - 1]
      : resolveSnapshotId(existing, options.previous);
  const manifest = await writeSnapshot({
    importsDir,
    snapshotId: runId,
    scrapedAt: run.startedAt,
    rootGizmoIds: rootIds,
    records,
    ...(previousSnapshotId ? { previousSnapshotId } : {}),
  });
  await verifySnapshot(importsDir, manifest);

  if (previousSnapshotId) {
    const previous = await readSnapshotManifest(importsDir, previousSnapshotId);
    const diff = diffSnapshots(previous, manifest);
    await writeFile(
      join(snapshotDir(importsDir, runId), 'diff-from-previous.json'),
      `${JSON.stringify(diff, null, 2)}\n`,
    );
    console.log(
      `Compared with ${previousSnapshotId}: ${diff.added.length} added, ${diff.changed.length} changed, ${diff.removed.length} removed.`,
    );
  }
  console.log(
    `Snapshot ${runId}: ${manifest.counts.decks} decks, ${manifest.counts.cards} cards, ${manifest.counts.materials} material responses, ${manifest.counts.media} media.`,
  );
  console.log(`Wrote ${join(snapshotDir(importsDir, runId), 'manifest.json')}`);
}

export async function runSnapshotDiff(
  env: CommandEnv,
  options: SnapshotDiffOptions,
): Promise<void> {
  const importsDir = resolve(options.importsDir ?? env.paths.importsDir);
  const ids = await listSnapshotIds(importsDir);
  const previousId = resolveSnapshotId(ids, options.previous);
  const currentId = resolveSnapshotId(ids, options.current);
  const previous = await readSnapshotManifest(importsDir, previousId);
  const current = await readSnapshotManifest(importsDir, currentId);
  await verifySnapshot(importsDir, previous);
  await verifySnapshot(importsDir, current);
  const diff = diffSnapshots(previous, current);
  if (options.out) {
    await mkdir(dirname(resolve(options.out)), { recursive: true });
    await writeFile(resolve(options.out), `${JSON.stringify(diff, null, 2)}\n`);
    console.log(`Wrote ${resolve(options.out)}`);
  } else {
    console.log(JSON.stringify(diff, null, 2));
  }
}
