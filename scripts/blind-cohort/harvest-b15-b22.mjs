// Collegiate 1.0 blind cohort B15–B22:
// Harvest brand-new public collegiate & HPR rocket design inputs into
// /tmp/astraea-b15-b22-inputs/ and raw flight telemetry directly into
// /tmp/astraea-b15-b22-sealed/ (mode 0400), recording SHA-256 digests in
// docs/internal/collegiate-1.0/B15-B22-SEALED-MANIFEST.json BEFORE any
// outcome file is opened.
//
// Usage: node scripts/blind-cohort/harvest-b15-b22.mjs [inputsDir] [sealedDir]
import { mkdir, writeFile, chmod } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join } from 'node:path';

const inputsRoot = process.argv[2] ?? '/tmp/astraea-b15-b22-inputs';
const sealedRoot = process.argv[3] ?? '/tmp/astraea-b15-b22-sealed';
const manifestPath = 'docs/internal/collegiate-1.0/B15-B22-SEALED-MANIFEST.json';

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
    id: 'B15-PSAS-Launch14',
    source: 'psas/Launch-14',
    commit: 'ab5ed42ef505ea532bfa77bf739ff28f1cdc050c',
    inputs: [
      { path: 'simulation/Launch-14.ork' },
    ],
    outcomes: [
      { path: 'data/PerfectFlite/altimeter.pf2' },
      { path: 'data/TeleMetrum/2026-05-16-serial-11511-flight-0001-via-7247.telem' },
    ],
  },
  {
    id: 'B16-ICL-APEX-I',
    source: 'icl-rocketry/art-designs',
    commit: 'c0885352869b911df0ef0a7a41e127c486429603',
    inputs: [
      { path: 'APEX.ork' },
      { repo: 'icl-rocketry/art-designs', commit: 'e13510359c596cb97986a74d71c64e004c1cbebd', path: 'Rockets that flew/APEX 29.08.2021.ork' },
    ],
    outcomes: [
      { repo: 'icl-rocketry/art-data', commit: 'bee1c863eb7da701e93da640862aea94d04a8af0', path: 'APEX I/apexI-jul02.pf2' },
      { repo: 'icl-rocketry/art-data', commit: 'bee1c863eb7da701e93da640862aea94d04a8af0', path: 'APEX I/APEXI-jul02-custom_parsed.csv' },
    ],
  },
  {
    id: 'B17-ProjG-DX3',
    source: 'proj-g/rocket',
    commit: '31c9e6349dcae74c0420d59fcfe5e11ee502ecbd',
    inputs: [
      { path: 'Designs/DX3 2.6in/dx3.rkt/dx3.ork' },
    ],
    outcomes: [
      { path: 'flight_data/DX3/2020-06-27 J415.txt' },
      { path: 'Designs/DX3 2.6in/Flight Data/2019JUN29 Flight 3.pf2' },
      { path: 'flight_data/DX3/2019-06-29 I225.txt' },
    ],
  },
  {
    id: 'B18-SpaceConcordia-Arcturus',
    source: 'spaceconcordia/rocketry-performance',
    commit: 'baa7a7fe3cfbf194c9b98a1caca5680dd40ef2ba',
    inputs: [
      { path: 'models/OpenRocket/arcturus_2_0.ork' },
      { path: 'data/motors/Cesaroni_M1540.eng' },
      { path: 'data/motors/Cesaroni_M1590.eng' },
    ],
    outcomes: [
      { path: 'data/Arcturus_Analysis/Arcturus Flight Data/RocketFlightCleanedBmp.csv' },
      { path: 'data/Arcturus_Analysis/Arcturus Flight Data/RocketFlightCleaned.csv' },
    ],
  },
  {
    id: 'B19-ICL-ASTRA-Mk1',
    source: 'icl-rocketry/art-designs',
    commit: 'e13510359c596cb97986a74d71c64e004c1cbebd',
    inputs: [
      { path: 'Rockets that flew/ASTRA 11.04.2021.ork' },
    ],
    outcomes: [
      { repo: 'icl-rocketry/art-data', commit: 'bee1c863eb7da701e93da640862aea94d04a8af0', path: 'ASTRA Mk 1/astra_apr11.pf2' },
      { repo: 'icl-rocketry/art-data', commit: 'bee1c863eb7da701e93da640862aea94d04a8af0', path: 'ASTRA Mk 1/pnut_apr11.csv' },
    ],
  },
  {
    id: 'B20-Northeastern-PTR',
    source: 'AIAANortheastern/KarmanSims',
    commit: '0d4e22e783bee316fc50e7ec7dca085189c4aaa3',
    inputs: [
      { path: 'P_Test/Parachute Test V3.6.ork' },
      { path: 'Motor files/full-rasp.eng' },
    ],
    outcomes: [
      { path: 'Flight Data - Recorded/10-28-17_NH_PTR/PTR_telemetry_10-28-17.txt' },
      { path: 'Flight Data - Recorded/10-28-17_NH_PTR/PTR_F03.telem' },
    ],
  },
  {
    id: 'B21-Hatcher-Phoenix75',
    source: 'rlhatcher/rocketry-files',
    commit: '2ddcaf8858a71f9b4d910877c603ed95fe0a9769',
    inputs: [
      { path: 'phoenix/phoenix-L.ork' },
    ],
    outcomes: [
      { path: 'phoenix/20230430-phoenix.pf2' },
      { path: 'phoenix/20230430-phoenix.csv' },
    ],
  },
  {
    id: 'B22-Procyon-Vega',
    source: 'prs2026/Procyon',
    commit: '51e79cce477c654812eaec98f2136d10b662ff38',
    inputs: [
      { path: 'sim files/vega.ork' },
    ],
    outcomes: [
      { path: 'strat data/vegarealflight.pf2' },
    ],
  },
];

// Official ThrustCurve motor files for COTS motors not shipped inside the repos.
const THRUSTCURVE_MOTORS = [
  { name: 'Cesaroni_N2540.rse', manufacturer: 'Cesaroni', commonName: 'N2540' },
  { name: 'Cesaroni_I216.rse', manufacturer: 'Cesaroni', commonName: 'I216' },
  { name: 'Cesaroni_G54.rse', manufacturer: 'Cesaroni', commonName: 'G54' },
  { name: 'AeroTech_J415W.rse', manufacturer: 'AeroTech', commonName: 'J415W' },
  { name: 'AeroTech_I435T.rse', manufacturer: 'AeroTech', commonName: 'I435T' },
  { name: 'AeroTech_L1256WS.rse', manufacturer: 'AeroTech', commonName: 'L1256WS' },
  { name: 'AeroTech_H148R.rse', manufacturer: 'AeroTech', commonName: 'H148R' },
];

async function fetchThrustCurveMotor(spec) {
  const queries = [
    { commonName: spec.commonName, manufacturer: spec.manufacturer },
    { designation: spec.commonName },
    { commonName: spec.commonName.replace(/[A-Z]+$/, '') },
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
    hit = results.find((r) => (r.manufacturer ?? '').toLowerCase().includes(spec.manufacturer.toLowerCase())
      || (r.manufacturerAbbrev ?? '').toLowerCase() === (spec.manufacturer === 'Cesaroni' ? 'cti' : 'at'))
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
  const rse = dl.results?.find((r) => r.format === 'RockSim') ?? dl.results?.[0];
  if (!rse?.data) return null;
  return {
    motorId: hit.motorId,
    commonName: hit.commonName,
    designation: hit.designation,
    format: rse.format,
    buf: Buffer.from(rse.data, 'base64'),
  };
}

await mkdir(inputsRoot, { recursive: true });
await mkdir(sealedRoot, { recursive: true });
await mkdir(join(inputsRoot, 'motors'), { recursive: true });

const manifest = {
  cohort: 'B15-B22',
  harvestedAt: new Date().toISOString(),
  inputsRoot,
  sealedRoot,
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
  if (!got) {
    console.log(`ThrustCurve lookup missed: ${m.manufacturer} ${m.commonName}`);
    continue;
  }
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
  console.log(`Motor ${file}: ${got.commonName} (${got.format}, ${got.buf.length} B)`);
}

await writeFile(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
console.log(`Wrote sealed manifest -> ${manifestPath}`);
