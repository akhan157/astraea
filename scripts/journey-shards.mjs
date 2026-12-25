import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { availableParallelism } from 'node:os';

/**
 * Choose which journey groups run. With neither argument every group runs.
 * `only` is a group name. `shard` is "2/3": groups go longest first to the
 * least-loaded shard, so a new group always lands in exactly one shard.
 * The groups that run keep their listed order.
 */
export function selectGroups(groups, only, shard) {
  assert.ok(!only || !shard, 'Set ASTRAEA_ONLY_JOURNEYS or ASTRAEA_JOURNEY_SHARD, not both');
  if (only) {
    const selected = groups.filter((group) => group.name === only);
    assert.ok(selected.length > 0, `Unknown ASTRAEA_ONLY_JOURNEYS: ${only}`);
    return selected;
  }
  if (!shard) return groups;
  const [, index, count] = (/^(\d+)\/(\d+)$/.exec(shard) ?? []).map(Number);
  assert.ok(index >= 1 && index <= count && count <= groups.length, `Invalid ASTRAEA_JOURNEY_SHARD: ${shard}`);
  const shards = Array.from({ length: count }, () => ({ seconds: 0, groups: new Set() }));
  for (const group of [...groups].sort((a, b) => b.seconds - a.seconds)) {
    const target = shards.reduce((least, next) => (next.seconds < least.seconds ? next : least));
    target.groups.add(group);
    target.seconds += group.seconds;
  }
  return groups.filter((group) => shards[index - 1].groups.has(group));
}

/**
 * Decide how many local parallel shard processes to launch.
 * Keeps single-process execution when a journey or shard is already chosen,
 * or under CI unless ASTRAEA_BROWSER_WORKERS is set explicitly.
 */
export function resolveParallelWorkers(
  env = process.env,
  { cpuCount = availableParallelism(), defaultMax = 4, maxWorkers = 8 } = {},
) {
  if (env.ASTRAEA_ONLY_JOURNEYS || env.ASTRAEA_JOURNEY_SHARD) return 1;
  if (env.ASTRAEA_BROWSER_WORKERS !== undefined && env.ASTRAEA_BROWSER_WORKERS !== '') {
    const parsed = Number(env.ASTRAEA_BROWSER_WORKERS);
    assert.ok(
      Number.isSafeInteger(parsed) && parsed >= 1 && parsed <= maxWorkers,
      `Invalid ASTRAEA_BROWSER_WORKERS: ${env.ASTRAEA_BROWSER_WORKERS} (expected 1..${maxWorkers})`,
    );
    return parsed;
  }
  if (env.CI) return 1;
  return Math.min(defaultMax, maxWorkers, Math.max(1, Math.floor(cpuCount / 2)));
}

function forwardLines(stream, prefix, target) {
  let pending = '';
  stream.setEncoding('utf8');
  stream.on('data', (chunk) => {
    pending += chunk;
    const lines = pending.split(/\r?\n/);
    pending = lines.pop() ?? '';
    for (const line of lines) target.write(`${prefix}${line}\n`);
  });
  stream.on('end', () => {
    if (pending.length > 0) target.write(`${prefix}${pending}\n`);
  });
}

/**
 * Run `scriptPath` across `workers` parallel shard child processes so every
 * shard executes with its own browser, server and final no-error assertion.
 */
export async function runParallelShards(scriptPath, workers, { env = process.env, label = 'browser' } = {}) {
  const startedAll = Date.now();
  const children = new Set();
  const forwardSignal = (signal) => {
    for (const child of children) child.kill(signal);
  };
  process.on('SIGINT', forwardSignal);
  process.on('SIGTERM', forwardSignal);
  try {
    const results = await Promise.all(Array.from({ length: workers }, (_, idx) => new Promise((resolve) => {
      const shard = `${idx + 1}/${workers}`;
      const prefix = `[shard ${shard}] `;
      const started = Date.now();
      const child = spawn(process.execPath, [scriptPath], {
        env: { ...env, ASTRAEA_JOURNEY_SHARD: shard, ASTRAEA_BROWSER_WORKERS: '1' },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      children.add(child);
      forwardLines(child.stdout, prefix, process.stdout);
      forwardLines(child.stderr, prefix, process.stderr);
      child.on('close', (code, signal) => {
        children.delete(child);
        resolve({ shard, code, signal, seconds: ((Date.now() - started) / 1000).toFixed(1) });
      });
    })));
    const totalSeconds = ((Date.now() - startedAll) / 1000).toFixed(1);
    const summary = results.map((r) => `${r.shard} ${r.seconds}s`).join(', ');
    console.log(`Parallel ${label} shards (${workers}): ${summary} (wall ${totalSeconds}s)`);
    const failed = results.filter((r) => r.code !== 0);
    if (failed.length > 0) {
      const detail = failed.map((r) => `${r.shard} (${r.signal ?? `exit ${r.code}`})`).join(', ');
      throw new Error(`Parallel ${label} shards failed: ${detail}`);
    }
  } finally {
    process.off('SIGINT', forwardSignal);
    process.off('SIGTERM', forwardSignal);
  }
}
