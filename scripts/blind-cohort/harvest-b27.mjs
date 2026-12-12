// Blind validation addendum B27 (BYU Rocketry FAR Test Flight — AeroTech O5500X-PS):
// Harvests design input into /tmp/astraea-b27-inputs/ and seals Primary Raven,
// Secondary Raven, and GPS Tracker telemetry directly into /tmp/astraea-b27-sealed/
// (mode 0400), recording SHA-256 digests BEFORE any outcome file is opened.
import { mkdir, writeFile, chmod, copyFile, readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join } from 'node:path';

const inputsRoot = process.argv[2] ?? '/tmp/astraea-b27-inputs';
const sealedRoot = process.argv[3] ?? '/tmp/astraea-b27-sealed';
const manifestPath = 'docs/internal/collegiate-1.0/B27-SEALED-MANIFEST.json';

const UA = { 'User-Agent': 'astraea-blind-harvest' };
const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');
const enc = (p) => p.split('/').map(encodeURIComponent).join('/');
const safeName = (p) => p.split('/').pop().replace(/[^A-Za-z0-9._-]+/g, '_');

async function fetchBlob(repo, commit, path) {
  const url = `https://raw.githubusercontent.com/${repo}/${commit}/${enc(path)}`;
  const res = await fetch(url, { headers: UA });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${repo}@${commit.slice(0, 8)}:${path}`);
  const raw = Buffer.from(await res.arrayBuffer());
  if (raw.length < 300 && raw.toString('utf8').startsWith('version https://git-lfs.github.com/spec/v1')) {
    const oid = /oid sha256:([0-9a-f]{64})/.exec(raw.toString('utf8'))?.[1];
    const lfsRes = await fetch(`https://media.githubusercontent.com/media/${repo}/${commit}/${enc(path)}`, { headers: UA });
    if (!lfsRes.ok) throw new Error(`LFS HTTP ${lfsRes.status} for ${repo}:${path}`);
    const lfs = Buffer.from(await lfsRes.arrayBuffer());
    if (oid && sha256(lfs) !== oid) throw new Error(`LFS hash mismatch for ${repo}:${path}`);
    return { buf: lfs, lfsOid: oid ?? null };
  }
  return { buf: raw, lfsOid: null };
}

const repo = 'legomyleg/BYU_Telemetry_HUD';
const commit = 'c66c04f4b35c55147796e5856543661826bf361d';
const vehicleId = 'B27-BYU-FAR';

await mkdir(join(inputsRoot, vehicleId), { recursive: true });
await mkdir(join(inputsRoot, 'motors'), { recursive: true });
await mkdir(join(sealedRoot, vehicleId), { recursive: true });

const designPath = 'data/FAR Test Flight/FAR.ork';
const { buf: orkBuf } = await fetchBlob(repo, commit, designPath);
await writeFile(join(inputsRoot, vehicleId, 'FAR.ork'), orkBuf);

// Reuse exact ThrustCurve official cert AeroTech O5500X-PS RASP .eng
const motorSrc = '/tmp/astraea-b23-b26-inputs/motors/AeroTech_O5500X.eng';
const motorDest = join(inputsRoot, 'motors', 'AeroTech_O5500X.eng');
await copyFile(motorSrc, motorDest);
const motorBuf = await readFile(motorDest);

const outcomes = [
  'data/FAR Test Flight/Primary Raven Data/Primary_lowrate.csv',
  'data/FAR Test Flight/Secondary Raven Data/Secondary_lowrate.csv',
  'data/FAR Test Flight/GPS Tracker Data/GPSTrk05406_03-21-2026_11_52_18.csv',
];

const sealed = [];
for (const p of outcomes) {
  const { buf, lfsOid } = await fetchBlob(repo, commit, p);
  const file = safeName(p);
  const dest = join(sealedRoot, vehicleId, file);
  try { await chmod(dest, 0o600); } catch { /* new */ }
  await writeFile(dest, buf);
  await chmod(dest, 0o400);
  sealed.push({ repo, commit, path: p, file, bytes: buf.length, sha256: sha256(buf), ...(lfsOid ? { lfsOid } : {}) });
}

const wasmBuf = await readFile('src/engine/astraea_engine.wasm');
const manifest = {
  cohort: 'B27',
  harvestedAt: new Date().toISOString(),
  inputsRoot,
  sealedRoot,
  engineCommit: '7e2bc1adeb67e11ff5e11b3620823d80baed7a87',
  engineWasmSha256: sha256(wasmBuf),
  note: 'Raw flight telemetry harvested directly into mode-0400 files without reading or printing any outcome values.',
  vehicles: [
    {
      id: vehicleId,
      source: repo,
      commit,
      inputs: [{ repo, commit, path: designPath, file: 'FAR.ork', bytes: orkBuf.length, sha256: sha256(orkBuf) }],
      sealed,
    },
  ],
  motors: [
    {
      file: 'AeroTech_O5500X.eng',
      motorId: '5f4294d2000231000000046c',
      designation: 'O5500X-PS',
      format: 'RASP',
      source: 'cert',
      bytes: motorBuf.length,
      sha256: sha256(motorBuf),
    },
  ],
};

await writeFile(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
console.log(`Harvested ${vehicleId}: 1 design, 1 cert motor, ${sealed.length} sealed logs -> ${manifestPath}`);
