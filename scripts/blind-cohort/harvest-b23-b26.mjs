// Collegiate 1.0 blind cohort addendum B23–B26:
// Harvest 4 brand-new public collegiate & LPR/HPR rocket design inputs into
// /tmp/astraea-b23-b26-inputs/ and raw flight telemetry directly into
// /tmp/astraea-b23-b26-sealed/ (mode 0400), recording SHA-256 digests in
// docs/internal/collegiate-1.0/B23-B26-SEALED-MANIFEST.json BEFORE any
// outcome file is opened.
//
// Usage: node scripts/blind-cohort/harvest-b23-b26.mjs [inputsDir] [sealedDir]
import { mkdir, writeFile, chmod } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join } from 'node:path';

const inputsRoot = process.argv[2] ?? '/tmp/astraea-b23-b26-inputs';
const sealedRoot = process.argv[3] ?? '/tmp/astraea-b23-b26-sealed';
const manifestPath = 'docs/internal/collegiate-1.0/B23-B26-SEALED-MANIFEST.json';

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

const VEHICLES = [
  {
    id: 'B23-ITBA-Aconcagua',
    source: 'vnemegabriel/CFD-ITBA-ROCKETRY',
    commit: 'e49dbd73f63d410135bc34c3ce358f06b0eccd26',
    inputs: [
      { path: 'flightModel/flightData/Aconcagua.ork' },
    ],
    outcomes: [
      { path: 'flightModel/flightData/AconcaguaIREC_TeleMega.csv' },
    ],
  },
  {
    id: 'B24-UTRGV-Itzamina',
    source: 'Lmx154/RL-RocketPy-Notebook',
    commit: '80c9cd6a9cd338ec12d13171cb564b2764493bed',
    inputs: [
      { path: 'data/Lonestar_2026_Itzamina/Lonestar_2026_Itzamina.ork' },
      { path: 'data/AeroTech_M2500T.eng' },
    ],
    outcomes: [
      { path: 'data/Lonestar_2026_Itzamina/BlRv_SN2487 LR_03-29-2026_08_47_13.csv' },
      { path: 'data/Lonestar_2026_Itzamina/UTRGV GPS _03-29-2026_08_47_14.csv' },
    ],
  },
  {
    id: 'B25-PSP-DarkMatter2',
    source: 'PSP-High-Altitude/OpenRocket-Files',
    commit: '3deb9c3adf4af5f10e6bd4bddb157806b1c05d9e',
    inputs: [
      { path: 'DM2/DarkMatter2.ork' },
      { path: 'DM3/DarkMatter3.ork' },
    ],
    outcomes: [
      {
        repo: 'PSP-High-Altitude/PSP-HA-Flight-Analysis',
        commit: 'd78e8e5414e516cb49506f1a624d2b7625085f26',
        path: 'Real Time State Estimation (MATLAB)/DM2-2023-04-15-serial-8183-flight-0001-via-5324.csv',
      },
      {
        repo: 'PSP-High-Altitude/PSP-HA-Flight-Analysis',
        commit: 'd78e8e5414e516cb49506f1a624d2b7625085f26',
        path: 'Real Time State Estimation (MATLAB)/DM3-2023-11-12-serial-8183-flight-0002.csv',
      },
    ],
  },
  {
    id: 'B26-GreenEggs',
    source: 'boulaetans/numericalrocketry',
    commit: '136ab67cdce735584cd7a72533d190a8972436e5',
    inputs: [
      { path: 'data/green_eggs_openrocket_design.ork' },
      { path: 'src/numericalrocketry/motors/estes_c11.eng' },
    ],
    outcomes: [
      { path: 'data/green_eggs_real_flight_raw.csv' },
    ],
  },
];

const THRUSTCURVE_MOTORS = [
  { name: 'AeroTech_O5500X.eng', manufacturer: 'AeroTech', commonName: 'O5500', preferFormat: 'RASP', matchCode: 'O5500X' },
  { name: 'AeroTech_M1340W.rse', manufacturer: 'AeroTech', commonName: 'M1340', preferFormat: 'RockSim', matchCode: 'M1340W' },
];

async function fetchThrustCurveMotor(spec) {
  const queries = [
    { commonName: spec.commonName, manufacturer: spec.manufacturer },
    { commonName: spec.commonName },
  ];
  let hit = null;
  for (const body of queries) {
    const searchRes = await fetch('https://www.thrustcurve.org/api/v1/search.json', {
      method: 'POST',
      headers: { ...UA, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!searchRes.ok) continue;
    const search = await searchRes.json();
    const results = search.results ?? [];
    hit = results.find((r) => (r.manufacturer ?? '').toLowerCase().includes(spec.manufacturer.toLowerCase()))
      ?? results[0];
    if (hit?.motorId) break;
  }
  if (!hit?.motorId) return null;
  const dlRes = await fetch('https://www.thrustcurve.org/api/v1/download.json', {
    method: 'POST',
    headers: { ...UA, 'Content-Type': 'application/json' },
    body: JSON.stringify({ motorId: hit.motorId, data: 'file' }),
  });
  if (!dlRes.ok) return null;
  const dl = await dlRes.json();
  const list = dl.results ?? [];
  const decode = (r) => Buffer.from(r.data, 'base64').toString('utf8');
  const chosen = list.find((r) => r.format === spec.preferFormat && (!spec.matchCode || decode(r).includes(spec.matchCode)) && r.source === 'cert')
    ?? list.find((r) => (!spec.matchCode || decode(r).includes(spec.matchCode)) && r.source === 'cert')
    ?? list.find((r) => r.format === spec.preferFormat)
    ?? list[0];
  if (!chosen?.data) return null;
  return {
    motorId: hit.motorId,
    commonName: hit.commonName,
    designation: hit.designation,
    format: chosen.format,
    source: chosen.source ?? null,
    buf: Buffer.from(chosen.data, 'base64'),
  };
}

await mkdir(inputsRoot, { recursive: true });
await mkdir(sealedRoot, { recursive: true });
await mkdir(join(inputsRoot, 'motors'), { recursive: true });

const manifest = {
  cohort: 'B23-B26',
  harvestedAt: new Date().toISOString(),
  inputsRoot,
  sealedRoot,
  publishedEngineUrl: 'https://astraea-5e2.pages.dev/assets/astraea_engine-P2IuejSI.wasm',
  publishedEngineSha256: '9172986156e716e250fb4d6261e1f7fa24576d5ef5c1b53910546e95b23ebce8',
  note: 'Raw flight telemetry harvested directly into mode-0400 files without reading or printing any outcome values.',
  vehicles: [],
  motors: [],
};

for (const v of VEHICLES) {
  const vInDir = join(inputsRoot, v.id);
  const vOutDir = join(sealedRoot, v.id);
  await mkdir(vInDir, { recursive: true });
  await mkdir(vOutDir, { recursive: true });

  const inputs = [];
  for (const item of v.inputs) {
    const repo = item.repo ?? v.source;
    const commit = item.commit ?? v.commit;
    const { buf, lfsOid } = await fetchBlob(repo, commit, item.path);
    const file = safeName(item.path);
    await writeFile(join(vInDir, file), buf);
    inputs.push({ repo, commit, path: item.path, file, bytes: buf.length, sha256: sha256(buf), ...(lfsOid ? { lfsOid } : {}) });
  }

  const sealed = [];
  for (const item of v.outcomes) {
    const repo = item.repo ?? v.source;
    const commit = item.commit ?? v.commit;
    const { buf, lfsOid } = await fetchBlob(repo, commit, item.path);
    const file = safeName(item.path);
    const dest = join(vOutDir, file);
    try { await chmod(dest, 0o600); } catch { /* new file */ }
    await writeFile(dest, buf);
    await chmod(dest, 0o400);
    sealed.push({ repo, commit, path: item.path, file, bytes: buf.length, sha256: sha256(buf), ...(lfsOid ? { lfsOid } : {}) });
  }

  manifest.vehicles.push({ id: v.id, source: v.source, commit: v.commit, inputs, sealed });
  console.log(`Harvested ${v.id}: ${inputs.length} design input(s), ${sealed.length} sealed log(s)`);
}

for (const m of THRUSTCURVE_MOTORS) {
  await new Promise((r) => setTimeout(r, 600));
  const got = await fetchThrustCurveMotor(m);
  if (!got) throw new Error(`ThrustCurve lookup missed: ${m.manufacturer} ${m.commonName}`);
  const ext = got.format === 'RockSim' ? '.rse' : '.eng';
  const file = m.name.replace(/\.(rse|eng)$/, ext);
  await writeFile(join(inputsRoot, 'motors', file), got.buf);
  manifest.motors.push({
    file,
    motorId: got.motorId,
    designation: got.designation,
    commonName: got.commonName,
    format: got.format,
    bytes: got.buf.length,
    sha256: sha256(got.buf),
  });
  console.log(`Motor ${file}: ${got.designation} (${got.format}, ${got.buf.length} B)`);
}

await writeFile(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
console.log(`Wrote sealed manifest -> ${manifestPath}`);
