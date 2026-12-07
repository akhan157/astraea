// Collegiate 1.0 Track 2, blind cohort B2–B6: harvest 5 additional independent
// public rocket vehicles across 3 independent GitHub sources (burnoutlabs,
// UND-ARC 2024 NASA SL Full-Scale & Subscale, UND-ARC 2024 IREC 30k, and
// osu-bsli IREC) at pinned commits, and SEAL all raw outcome CSVs (mode 0400)
// with SHA-256 hashes BEFORE any outcome is opened.
//
// Usage: node scripts/blind-cohort/harvest-b2-b6.mjs <root dir>
import { mkdir, writeFile, chmod } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join } from 'node:path';

const root = process.argv[2];
if (!root) throw new Error('usage: harvest-b2-b6.mjs <root dir>');

const UA = { 'User-Agent': 'astraea-blind-harvest' };
const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');
const enc = (p) => p.split('/').map(encodeURIComponent).join('/');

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
    id: 'B2-Hyperion-II',
    source: 'burnoutlabs/Hyperion-II',
    commit: 'edaa558bf3c4c475f9f6d75248d570f38a039d7a',
    inputs: [
      'ork/hyperion_II_v2.ork',
      'ork/hyperion_II_v3.ork',
    ],
    outcomes: [
      'flight-data/2025-08-21_primary_blueraven_lr.csv',
      'flight-data/2025-08-21_redundant_telemega.csv',
    ],
  },
  {
    id: 'B3-UND-SLI-2024-Full',
    source: 'UND-ARC/Nasa-SLI-2024',
    commit: '97bee76eb42d6d0e116fc18d40e57f107428c0aa',
    inputs: [
      'OpenRocket/2024_NASA_L1420.ork',
      'OpenRocket/2024_NASA_L1420_Emergency.ork',
    ],
    outcomes: [
      'Data/Full Scale Launch 1/Primary_Data.csv',
      'Data/Full Scale Launch 1/Secondary Data.csv',
      'Data/Huntsville/University of North Dakota Raw Altimeter Data - Huntsville.csv',
    ],
  },
  {
    id: 'B4-UND-SLI-2024-Scale',
    source: 'UND-ARC/Nasa-SLI-2024',
    commit: '97bee76eb42d6d0e116fc18d40e57f107428c0aa',
    inputs: [
      'OpenRocket/2024_NASA_L1420_Scale.ork',
    ],
    outcomes: [
      'Data/Scale/Scale_Stratologger.csv',
    ],
  },
  {
    id: 'B5-UND-IREC-2024',
    source: 'UND-ARC/IREC-ARC-2024',
    commit: '94a991bfc61420b9c89df43f26f61f65934b1e34',
    inputs: [
      'OpenRocket/2024_IREC_30k_V2.ork',
      'OpenRocket/2024_IREC_30k_updated.ork',
    ],
    outcomes: [
      'Analysis/IREC_Primary_Flight_Data.csv',
      'Analysis/IREC_Secondary_Flight_Data.csv',
    ],
  },
  {
    id: 'B6-OSU-BSLI-Nomad',
    source: 'osu-bsli/irec',
    commit: '4c85b4b12a2c38f865d83b121bc5f12c9fc4801f',
    inputs: [
      'obsolete/config-and-testing/openrocket-plugin-airbrakes/IREC 4.22.26.ork',
      'obsolete/config-and-testing/openrocket-plugin-airbrakes/WW_4.22.26 [OM].eng',
    ],
    outcomes: [
      'flight-data-logs/nomad_irec_2026_6_18/analysis/2026-06-17 Nomad IREC EasyMini Poland.csv',
      'flight-data-logs/nomad_test_flight_2026-4-11/TeleGPS_GPS_data.csv',
      'flight-data-logs/nomad_test_flight_2026-4-11/nomad_test_flight_2026-4-11_flight_only.csv',
    ],
  },
];

// Resolve exact 40-char commit SHAs via git ls-remote if needed, or fetch directly using the prefix/full SHA.
import { execFileSync } from 'node:child_process';
function resolveHead(repo) {
  const out = execFileSync('git', ['ls-remote', `https://github.com/${repo}.git`, 'HEAD'], { encoding: 'utf8' });
  return out.trim().split(/\s+/)[0];
}

const manifest = { harvestedAt: new Date().toISOString(), vehicles: [] };

for (const v of VEHICLES) {
  const commit = resolveHead(v.source);
  const inDir = join(root, 'inputs', v.id);
  const sealDir = join(root, 'sealed', v.id);
  await mkdir(inDir, { recursive: true });
  await mkdir(sealDir, { recursive: true });
  const inputs = [];
  const sealed = [];
  for (const p of v.inputs) {
    const { buf, lfsOid } = await fetchBlob(v.source, commit, p);
    const name = p.split('/').pop().replace(/[^A-Za-z0-9._-]+/g, '_');
    await writeFile(join(inDir, name), buf);
    inputs.push({ path: p, file: name, bytes: buf.length, sha256: sha256(buf), lfsOid });
  }
  for (const p of v.outcomes) {
    const { buf, lfsOid } = await fetchBlob(v.source, commit, p);
    const name = p.replace(/[^A-Za-z0-9._-]+/g, '_');
    const file = join(sealDir, name);
    await writeFile(file, buf);
    await chmod(file, 0o400);
    sealed.push({ path: p, file: name, bytes: buf.length, sha256: sha256(buf), lfsOid });
  }
  manifest.vehicles.push({ id: v.id, source: v.source, commit, inputs, sealed });
  console.log(`${v.id} (${v.source}@${commit.slice(0, 10)}): ${inputs.length} inputs, ${sealed.length} sealed outcomes (0400)`);
}

await writeFile(join(root, 'SEALED-MANIFEST.json'), JSON.stringify(manifest, null, 2));
console.log(`Manifest written to ${join(root, 'SEALED-MANIFEST.json')}`);
