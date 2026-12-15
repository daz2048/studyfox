import { parseBundle, checkBundleIntegrity } from '@julia-studyfox/core';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  parseSnapshotManifest,
  verifySnapshot,
} from '../../../tools/gizmo-export/src/imports/snapshot.ts';
import { parseCatalogManifest } from '../../../tools/gizmo-export/src/catalog/build.ts';
import { scanForLeaks } from '../../../tools/gizmo-export/src/redact.ts';
import { gitFiles, readText, type Check } from './common.ts';

/** Leak kinds that cannot occur in honest card content; ids and hashes are long hex by design. */
const BLOCKING_LEAKS = ['jwt', 'bearer-token'];

export function bundleProblems(file: string, text: string): string[] {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return [`${file}: not valid JSON`];
  }
  const parsed = parseBundle(json);
  if (!parsed.ok) return parsed.errors.map((e) => `${file}: ${e}`);
  const problems = checkBundleIntegrity(parsed.value).errors.map((e) => `${file}: ${e}`);
  for (const kind of scanForLeaks(text)) {
    if (BLOCKING_LEAKS.includes(kind)) problems.push(`${file}: contains a ${kind}`);
  }
  return problems;
}

export const dataValid: Check = async (root) => {
  const files = gitFiles(root, true);
  const readBundleText = (file: string) =>
    file.startsWith('imports_gizmo_ai/app-bundles/')
      ? readFileSync(join(root, file), 'utf8')
      : (readText(root, file) ?? '');
  const problems = files
    .filter(
      (file) =>
        /^data\/(bundles|backups)\/[^/]+\.json$/.test(file) ||
        /^imports_gizmo_ai\/app-bundles\/[^/]+\/[^/]+\.bundle\.json$/.test(file),
    )
    .flatMap((file) => bundleProblems(file, readBundleText(file)));
  for (const file of files.filter((name) =>
    /^imports_gizmo_ai\/snapshots\/[^/]+\/manifest\.json$/.test(name),
  )) {
    try {
      const manifest = parseSnapshotManifest(JSON.parse(readFileSync(join(root, file), 'utf8')));
      await verifySnapshot(`${root}/imports_gizmo_ai`, manifest);
    } catch (error) {
      problems.push(`${file}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  for (const file of files.filter((name) => name === 'imports_gizmo_ai/catalog.json')) {
    try {
      parseCatalogManifest(JSON.parse(readText(root, file) ?? ''));
    } catch (error) {
      problems.push(`${file}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return problems;
};
