// Collegiate 1.0 Track 2, blind cohort B1: harvest the public UND Advanced
// Rocketry Club 2023 archive (MIT, github.com/UND-ARC/RocketModels-2023) at a
// pinned commit, and SEAL the flight outcomes before anyone looks at them.
//
// - Inputs (design .ork files) go to <root>/inputs/ (Git LFS bodies fetched
//   from the public media endpoint).
// - Outcome files (raw altimeter CSV/PF2 of the full-scale flights) go to
//   <root>/sealed/ with mode 0400. Their SHA-256, size and path go to
//   <root>/SEALED-MANIFEST.json. This script never prints, parses or opens
//   their contents; scripts/blind-cohort/score-b1.mjs unseals them only after
//   the predictions are committed.
// - Team simulation exports (OpenRocket CSVs, *_Plots.csv, Matlab sim data)
//   are not downloaded at all.
//
// Usage: node scripts/blind-cohort/harvest-und-arc.mjs <root dir>
import { mkdir, writeFile, chmod, readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join } from 'node:path';

const COMMIT = '922c084fbb21583d8e84417a35de42a03bdbea58';
const REPO = 'UND-ARC/RocketModels-2023';
const root = process.argv[2];
if (!root) throw new Error('usage: harvest-und-arc.mjs <root dir>');
const INPUT = /^NASA\/OpenRocket\/[^/]+\.ork$/;
const OUTCOME = /^NASA\/Flight Data\/Full Scale[^/]*\/(?:[^/]+\/)?(?:NASAFLIGHT_)?(?:Primary|Secondary)\.(?:csv|pf2)$/;
const UA = { 'User-Agent': 'astraea-research-harvest' };

const tree = await (await fetch(`https://api.github.com/repos/${REPO}/git/trees/${COMMIT}?recursive=1`, { headers: UA })).json();
if (tree.truncated) throw new Error('tree truncated');
const blobs = tree.tree.filter((e) => e.type === 'blob');
const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');
const enc = (p) => p.split('/').map(encodeURIComponent).join('/');

async function body(path) {
  const raw = Buffer.from(await (await fetch(`https://raw.githubusercontent.com/${REPO}/${COMMIT}/${enc(path)}`, { headers: UA })).arrayBuffer());
  if (raw.length < 300 && raw.toString('utf8').startsWith('version https://git-lfs.github.com/spec/v1')) {
    const oid = /oid sha256:([0-9a-f]{64})/.exec(raw.toString('utf8'))?.[1];
    const lfs = Buffer.from(await (await fetch(`https://media.githubusercontent.com/media/${REPO}/${COMMIT}/${enc(path)}`, { headers: UA })).arrayBuffer());
    if (oid && sha256(lfs) !== oid) throw new Error(`LFS hash mismatch for ${path}`);
    return { buf: lfs, lfsOid: oid ?? null };
  }
  return { buf: raw, lfsOid: null };
}

await mkdir(join(root, 'inputs'), { recursive: true });
await mkdir(join(root, 'sealed'), { recursive: true });
const inputs = [], sealed = [];
for (const e of blobs) {
  if (INPUT.test(e.path)) {
    const { buf, lfsOid } = await body(e.path);
    const name = e.path.split('/').pop();
    await writeFile(join(root, 'inputs', name), buf);
    inputs.push({ path: e.path, file: name, bytes: buf.length, sha256: sha256(buf), lfsOid });
  } else if (OUTCOME.test(e.path)) {
    const { buf, lfsOid } = await body(e.path);
    const name = e.path.replace(/^NASA\/Flight Data\//, '').replace(/[^A-Za-z0-9._-]+/g, '_');
    const file = join(root, 'sealed', name);
    await writeFile(file, buf);
    await chmod(file, 0o400);
    sealed.push({ path: e.path, file: name, bytes: buf.length, sha256: sha256(buf), lfsOid });
  }
}
const manifest = { repo: REPO, commit: COMMIT, harvestedAt: new Date().toISOString(), inputs, sealed };
await writeFile(join(root, 'SEALED-MANIFEST.json'), JSON.stringify(manifest, null, 2));
console.log(`inputs ${inputs.length}: ${inputs.map((i) => i.file).join(', ')}`);
console.log(`sealed ${sealed.length} outcome files (contents not opened); manifest written`);
