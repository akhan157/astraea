// The workflow holds the update-feed concurrency group through upload and readback.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

function components(version) {
  if (typeof version !== 'string' || !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version)) {
    throw new Error('Expected a stable X.Y.Z version');
  }
  return version.split('.').map(BigInt);
}

export function shouldPromote(event, tag, current) {
  if (!tag.startsWith('v')) throw new Error('Expected a vX.Y.Z tag');
  const candidate = components(tag.slice(1));
  if (event === 'workflow_dispatch') return true;
  if (event !== 'release') throw new Error('Unexpected promotion event');
  const served = components(current?.version);
  const index = candidate.findIndex((part, i) => part !== served[i]);
  return index !== -1 && candidate[index] > served[index];
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { GITHUB_EVENT_NAME: event, TAG: tag } = process.env;
  const current = event === 'release' ? JSON.parse(readFileSync(process.argv[2], 'utf8')) : null;
  console.log(`promote=${shouldPromote(event, tag, current)}`);
}
