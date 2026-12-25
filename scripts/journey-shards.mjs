import assert from 'node:assert/strict';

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
