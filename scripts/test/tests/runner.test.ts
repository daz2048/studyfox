import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { AreaError, areaStages, fastStages, resolveAreaTests, workspaceOf } from '../areas.ts';
import { GUARDS } from '../guard.ts';
import { AREAS, SLOW_TESTS, SMOKE_STAGES, VERIFY_STAGES, WORKSPACES } from '../inventory.ts';
import { ROOT } from '../root.ts';
import { matchesGlob, normalizeArgv, selectStages, UsageError } from '../run.ts';

const exists = (path: string) => existsSync(join(ROOT, path));
const ids = (stages: { id: string }[]) => stages.map((s) => s.id);

describe('inventory', () => {
  it('has unique stage IDs and existing working directories', () => {
    expect(new Set(ids(VERIFY_STAGES)).size).toBe(VERIFY_STAGES.length);
    expect(new Set(ids(SMOKE_STAGES)).size).toBe(SMOKE_STAGES.length);
    expect(SMOKE_STAGES.slice(0, VERIFY_STAGES.length)).toEqual(VERIFY_STAGES);
    for (const stage of SMOKE_STAGES) if (stage.cwd) expect(exists(stage.cwd), stage.id).toBe(true);
  });

  it('only names guards that exist', () => {
    for (const stage of VERIFY_STAGES.filter((s) => s.command[1] === 'scripts/test/guard.ts')) {
      expect(Object.keys(GUARDS), stage.id).toContain(stage.command[2]);
    }
  });

  it('points every area at real sources, tests and specs, and every slow test at a file', () => {
    for (const [name, area] of Object.entries(AREAS)) {
      for (const source of area.source) expect(exists(source), `${name}: ${source}`).toBe(true);
      expect(() => resolveAreaTests(area.unit, exists), name).not.toThrow();
      for (const spec of area.e2e.filter((s) => s !== '*')) {
        expect(exists(`apps/web/e2e/${spec}.spec.ts`), `${name}: ${spec}`).toBe(true);
      }
      for (const other of area.alsoRun ?? []) expect(['*', ...Object.keys(AREAS)]).toContain(other);
    }
    for (const test of SLOW_TESTS) expect(exists(test), test).toBe(true);
  });

  it('assigns every unit test file under the workspaces to some area', () => {
    const covered = new Set(Object.values(AREAS).flatMap((a) => resolveAreaTests(a.unit, exists)));
    const isCovered = (file: string) =>
      [...covered].some((c) => file === c || file.startsWith(`${c}/`));
    const files = ['apps/web/tests', 'packages/core/tests', 'tools/gizmo-export/tests'].flatMap(
      (dir) => listTests(dir),
    );
    expect(files.filter((f) => !isCovered(f))).toEqual([]);
  });
});

function listTests(dir: string): string[] {
  return readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((entry) => {
    if (entry.isDirectory()) return listTests(`${dir}/${entry.name}`);
    return /\.test\.tsx?$/.test(entry.name) ? [`${dir}/${entry.name}`] : [];
  });
}

describe('stage selection', () => {
  it('matches globs with *', () => {
    expect(matchesGlob('unit.web', 'unit.*')).toBe(true);
    expect(matchesGlob('unit.web', 'unit')).toBe(false);
    expect(matchesGlob('static.lint', '*.lint')).toBe(true);
    expect(matchesGlob('a.b', 'a.b')).toBe(true);
    expect(matchesGlob('axb', 'a.b')).toBe(false);
  });

  it('labels --only and --from runs partial and an unfiltered run full', () => {
    expect(selectStages(VERIFY_STAGES, [], undefined).partial).toBe(false);
    const only = selectStages(VERIFY_STAGES, ['unit.*'], undefined);
    expect(ids(only.stages)).toEqual(['unit.core', 'unit.export', 'unit.web', 'unit.scripts']);
    expect(only.partial).toBe(true);
    const from = selectStages(VERIFY_STAGES, [], 'build.app');
    expect(ids(from.stages)).toEqual(['build.app', 'guard.no-network-dist', 'guard.bundle-size']);
    expect(from.partial).toBe(true);
  });

  it('rejects unknown stages and patterns', () => {
    expect(() => selectStages(VERIFY_STAGES, [], 'nope')).toThrow(UsageError);
    expect(() => selectStages(VERIFY_STAGES, ['nope.*'], undefined)).toThrow(UsageError);
  });

  it('accepts the repository-style -debug flag', () => {
    expect(normalizeArgv(['-debug', '--list'])).toEqual(['--debug', '--list']);
  });
});

describe('fast profile', () => {
  const always = () => true;

  it('does nothing when nothing changed', () => {
    expect(fastStages([], always)).toEqual([]);
  });

  it('scopes a web change to web: format, lint, one typecheck, related tests, no slow tests', () => {
    const stages = fastStages(['apps/web/src/features/study/queue.ts'], always);
    expect(ids(stages)).toEqual([
      'fast.format',
      'fast.lint',
      'fast.typecheck.web',
      'fast.unit.web',
    ]);
    const unit = stages.at(-1);
    expect(unit?.cwd).toBe('apps/web');
    expect(unit?.command).toContain('related');
    expect(unit?.command).toContain('tests/start.test.ts');
    expect(unit?.command).toContain('src/features/study/queue.ts');
  });

  it('widens a core change to every workspace and runs their whole suites without slow tests', () => {
    const stages = fastStages(['packages/core/src/schema/bundle.ts'], always);
    expect(ids(stages)).toEqual([
      'fast.format',
      'fast.lint',
      ...WORKSPACES.map((w) => `fast.typecheck.${w.name}`),
      ...WORKSPACES.filter((w) => w.unit).map((w) => `fast.unit.${w.name}`),
    ]);
    expect(stages.find((s) => s.id === 'fast.unit.web')?.command).toContain('tests/scale.test.ts');
  });

  it('only formats and checks links for a docs change, and notices deletions', () => {
    expect(ids(fastStages(['docs/a.md'], always))).toEqual(['fast.format', 'fast.docs-links']);
    expect(ids(fastStages(['docs/gone.md'], () => false))).toEqual(['fast.docs-links']);
  });

  it('never includes a build or a browser stage', () => {
    for (const files of [['packages/core/src/index.ts'], ['apps/web/e2e/roundtrip.spec.ts']]) {
      for (const stage of fastStages(files, always)) {
        expect(stage.tier).not.toBe('build');
        expect(stage.command).not.toContain('playwright');
      }
    }
  });

  it('maps files to workspaces', () => {
    expect(workspaceOf('tools/gizmo-export/src/cli.ts')?.name).toBe('export');
    expect(workspaceOf('scripts/test/run.ts')?.name).toBe('scripts');
    expect(workspaceOf('docs/a.md')).toBeUndefined();
  });
});

describe('area profile', () => {
  it('runs an area plus its dependents, without their slow tests', () => {
    const stages = areaStages(['db'], { e2e: false, exists });
    expect(ids(stages)).toEqual(['area.typecheck.web', 'area.unit.web']);
    const command = stages[1]?.command.join(' ') ?? '';
    for (const name of ['db', 'persist', 'scale', 'importExport', 'study', 'stats', 'search']) {
      expect(command).toContain(`tests/${name}.test.ts`);
    }
    expect(command).not.toContain('start.test.ts');
  });

  it('runs the slow test of the area that owns it', () => {
    const command = areaStages(['start'], { e2e: false, exists })[1]?.command.join(' ') ?? '';
    expect(command).toContain('tests/start.test.ts');
  });

  it('adds the area specs only with --e2e', () => {
    expect(ids(areaStages(['import-export'], { e2e: false, exists }))).not.toContain('area.e2e');
    const e2e = areaStages(['import-export'], { e2e: true, exists }).find(
      (s) => s.id === 'area.e2e',
    );
    expect(e2e?.command).toEqual([
      'playwright',
      'test',
      'e2e/roundtrip.spec.ts',
      'e2e/backup-folder.spec.ts',
      'e2e/import-edge.spec.ts',
      'e2e/local-images.spec.ts',
      'e2e/public-catalog.spec.ts',
      'e2e/import-formats.spec.ts',
      'e2e/scale.spec.ts',
      'e2e/auto-backup.spec.ts',
    ]);
  });

  it('treats a core change as everything except the build', () => {
    const stages = areaStages(['core'], { e2e: false, exists });
    expect(ids(stages)).toContain('unit.web');
    expect(ids(stages)).not.toContain('build.app');
  });

  it('rejects an unknown area and a missing test file', () => {
    expect(() => areaStages(['nope'], { e2e: false })).toThrow(AreaError);
    expect(() => resolveAreaTests(['apps/web/tests/missing'], () => false)).toThrow(AreaError);
  });
});
