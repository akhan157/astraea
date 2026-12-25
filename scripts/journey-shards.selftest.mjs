import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { resolveParallelWorkers, selectGroups } from './journey-shards.mjs';

const groups = [59, 65, 106, 25, 55, 36, 23, 87, 329, 62, 100].map((seconds, i) => ({ name: `g${i}`, seconds }));

test('the shards together run every group exactly once', () => {
  for (let count = 1; count <= groups.length; count++) {
    const ran = Array.from({ length: count }, (_, i) => selectGroups(groups, undefined, `${i + 1}/${count}`)).flat();
    assert.deepEqual(ran.map((g) => g.name).sort(), groups.map((g) => g.name).sort());
  }
});

test('no selection runs everything and bad selections fail', () => {
  assert.deepEqual(selectGroups(groups), groups);
  for (const shard of ['0/3', '4/3', '1', 'x', '1/99']) assert.throws(() => selectGroups(groups, undefined, shard));
  assert.throws(() => selectGroups(groups, 'typo'));
  assert.throws(() => selectGroups(groups, 'g1', '1/2'));
});

test('parallel worker resolution stays single-process in CI or targeted runs and caps local defaults', () => {
  assert.equal(resolveParallelWorkers({}, { cpuCount: 16 }), 4);
  assert.equal(resolveParallelWorkers({}, { cpuCount: 6 }), 3);
  assert.equal(resolveParallelWorkers({}, { cpuCount: 2 }), 1);
  assert.equal(resolveParallelWorkers({ CI: 'true' }, { cpuCount: 16 }), 1);
  assert.equal(resolveParallelWorkers({ ASTRAEA_ONLY_JOURNEYS: 'preview' }, { cpuCount: 16 }), 1);
  assert.equal(resolveParallelWorkers({ ASTRAEA_JOURNEY_SHARD: '1/4' }, { cpuCount: 16 }), 1);
  assert.equal(resolveParallelWorkers({ CI: 'true', ASTRAEA_BROWSER_WORKERS: '3' }, { cpuCount: 16 }), 3);
  assert.equal(resolveParallelWorkers({ ASTRAEA_BROWSER_WORKERS: '1' }, { cpuCount: 16 }), 1);
  for (const bad of ['0', '-1', 'abc', '1.5', '9']) {
    assert.throws(() => resolveParallelWorkers({ ASTRAEA_BROWSER_WORKERS: bad }, { cpuCount: 16 }));
  }
});

test('CI runs every shard of each browser and of product QA', async () => {
  const workflow = await readFile(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8');
  const entries = workflow.split(/^ +- name: /m).slice(1);
  for (const [browser, command] of [
    ['chromium', 'pnpm test:browser'], ['firefox', 'pnpm test:browser'], ['webkit', 'pnpm test:browser'],
    ['chromium', 'node scripts/product-qa.mjs'],
  ]) {
    const shards = entries
      .filter((entry) => entry.includes(`browser: ${browser}\n`) && entry.includes(`run: ${command}`))
      .map((entry) => /shard: (\d+\/\d+)/.exec(entry)?.[1] ?? '1/1').sort();
    const count = shards.length;
    assert.ok(count > 0, `${browser} has no job for ${command}`);
    assert.deepEqual(shards, Array.from({ length: count }, (_, i) => `${i + 1}/${count}`));
  }
});
