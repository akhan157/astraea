// Collegiate 1.0 Phase 2A, blind cohort B7–B14 (+ reserve B10-Reserve):
// Harvest public collegiate rocket design inputs into /tmp/astraea-b7-b14-inputs/
// and raw flight telemetry directly into /tmp/astraea-b7-b14-sealed/ (mode 0400),
// recording SHA-256 digests in docs/internal/collegiate-1.0/B7-B14-SEALED-MANIFEST.json
// BEFORE any outcome file is opened.
//
// Usage: node scripts/blind-cohort/harvest-b7-b14.mjs [inputsDir] [sealedDir]
import { mkdir, writeFile, chmod } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join } from 'node:path';

const inputsRoot = process.argv[2] ?? '/tmp/astraea-b7-b14-inputs';
const sealedRoot = process.argv[3] ?? '/tmp/astraea-b7-b14-sealed';
const manifestPath = 'docs/internal/collegiate-1.0/B7-B14-SEALED-MANIFEST.json';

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
    id: 'B7-NCSU-SLI-2024-Subscale',
    source: 'matthewsimpsonaero/High-Powered-Rocketry',
    commit: '0538a52ab0192d803c29e8243b4ff1de6f4b3ea9',
    inputs: [
      { path: 'OpenRocket/SubScale_v3_2.ork' },
      { path: 'RASAero/AeroTech_J500G.eng' },
      { path: 'RASAero/Subscale.CDX1' },
      { path: 'MATLAB/CDR/SubScale_Data_Processing.m' },
    ],
    outcomes: [
      { path: 'MATLAB/CDR/dtl31.csv' },
    ],
  },
  {
    id: 'B8-NCSU-SLI-2024-Full',
    source: 'matthewsimpsonaero/High-Powered-Rocketry',
    commit: '0538a52ab0192d803c29e8243b4ff1de6f4b3ea9',
    inputs: [
      { path: 'OpenRocket/FullScale_v4_1_as_built.ork' },
      { path: 'OpenRocket/FullScale_v4_1.ork' },
      { path: 'RASAero/FullScale.CDX1' },
      { path: 'RASAero/Full Scale Flight Profile.CDX1' },
      { path: 'MATLAB/FRR/VDF_Drag_Processing.m' },
      { path: 'MATLAB/PLAR/FlightProfile.m' },
    ],
    outcomes: [
      { path: 'MATLAB/FRR/VDF_Flight_Data.csv' },
      { path: 'MATLAB/FRR/dtl34.csv' },
      { path: 'MATLAB/PLAR/HuntsvilleFlight.csv' },
    ],
  },
  {
    id: 'B9-Rose-Hulman-2024-USLI',
    source: 'Rose-Rocketry/2024-USLI-Vehicle',
    commit: '885c080af2722b079c2ac8ea52197ecaa0f02cad',
    inputs: [
      { path: 'openrocket files/As-Built Design.ork' },
      { path: 'openrocket files/Flight-Config Windowbreaker Mk1.ork' },
      { path: 'openrocket files/Preflight-Config Windowbreaker Mk1.ork' },
      { path: 'openrocket files/3-23-2024 Flight.ork' },
      { path: 'massaudit.txt' },
    ],
    outcomes: [
      { path: 'Altimeter Files/2024-02-11-serial-8636-flight-0004.csv' },
    ],
  },
  {
    id: 'B10-NUSTARS-IREC-2026',
    source: 'NUSTARS/launch-vehicle',
    commit: '3f16c0083267d1b42fb3911bb37a14ca66b3ef5d',
    inputs: [
      { path: 'openrocket-files/IREC_25-26/FT1.ork' },
      { path: 'openrocket-files/IREC_25-26/84_ORK_PR3.ork' },
      { path: 'openrocket-files/IREC_25-26/IREC_current.ork' },
      { path: 'plotting/data-2026/FT1/FT1_properties.txt' },
    ],
    outcomes: [
      { path: 'plotting/data-2026/FT1/2026-03-08-serial-16162-flight-0003.csv' },
      { path: 'plotting/data-2026/Midland/Rocket_TeleMega.csv' },
      { path: 'plotting/data-2026/Midland/Rocket_BlRv_LR.csv' },
    ],
  },
  {
    id: 'B11-RIT-OTIS-IREC-2025',
    source: 'RIT-Launch-Initiative/irec-2025-analysis',
    commit: 'd9698ffbb52a1b0b0799f52d6f97feac02affb6c',
    inputs: [
      { path: 'rocket_files/IREC_2025_M6000ST-0.ork' },
      { path: 'RASAeroII/AeroTech_M6000ST.eng' },
      { path: 'RASAeroII/IREC2025.CDX1' },
      { path: 'rocket_files/Thrust_curves/M6000_THRUST_CURVE_ENGINE_FILE.eng' },
      { path: 'scripts/irec/prelaunch.m' },
      {
        repo: 'RIT-Launch-Initiative/IREC-2026-Systems',
        commit: '4aee9d9cb23b34f75edb2c983073ef8a7ab9e291',
        path: 'Post-mortem/post-flight/data/otis.ork',
      },
      {
        repo: 'RIT-Launch-Initiative/IREC-2026-Systems',
        commit: '4aee9d9cb23b34f75edb2c983073ef8a7ab9e291',
        path: 'Post-mortem/post-flight/data/otis.CDX1',
      },
      {
        repo: 'RIT-Launch-Initiative/IREC-2026-Systems',
        commit: '4aee9d9cb23b34f75edb2c983073ef8a7ab9e291',
        path: 'Post-mortem/post-flight/data/AeroTech_M6000ST_PS.eng',
      },
      {
        repo: 'RIT-Launch-Initiative/IREC-2026-Systems',
        commit: '4aee9d9cb23b34f75edb2c983073ef8a7ab9e291',
        path: 'Post-mortem/post-flight/load_conditions.m',
      },
    ],
    outcomes: [
      {
        repo: 'RIT-Launch-Initiative/flight-data',
        commit: 'ffa9f44fe03ab0938ae882648164b15e0872adcb',
        path: '2025/OTIS/RRC3/OTIS Primary RRC3.csv',
      },
      {
        repo: 'RIT-Launch-Initiative/flight-data',
        commit: 'ffa9f44fe03ab0938ae882648164b15e0872adcb',
        path: '2025/OTIS/RRC3/OTIS Secondary RRC3.csv',
      },
      {
        repo: 'RIT-Launch-Initiative/flight-data',
        commit: 'ffa9f44fe03ab0938ae882648164b15e0872adcb',
        path: '2025/OTIS/FeatherWeights/rocket_received.csv',
      },
    ],
  },
  {
    id: 'B12-RIT-OMEN-IREC-2024',
    source: 'RIT-Launch-Initiative/irec-2025-analysis',
    commit: 'd9698ffbb52a1b0b0799f52d6f97feac02affb6c',
    inputs: [
      { path: 'rocket_files/omen.ork', name: 'omen_2025_analysis.ork' },
      { path: 'RASAeroII/IREC2024.CDX1' },
      {
        repo: 'RIT-Launch-Initiative/IREC-2026-Systems',
        commit: '4aee9d9cb23b34f75edb2c983073ef8a7ab9e291',
        path: 'Post-mortem/post-flight/data/omen.ork',
        name: 'omen_postflight.ork',
      },
      {
        repo: 'RIT-Launch-Initiative/IREC-2026-Systems',
        commit: '4aee9d9cb23b34f75edb2c983073ef8a7ab9e291',
        path: 'Post-mortem/post-flight/data/omen.CDX1',
      },
    ],
    outcomes: [
      {
        repo: 'RIT-Launch-Initiative/flight-data',
        commit: 'ffa9f44fe03ab0938ae882648164b15e0872adcb',
        path: '2024/OMEN/OMEN_RRC3_Secondary_SN2.csv',
      },
    ],
  },
  {
    id: 'B13-Stanford-SSI-4in',
    source: 'stanford-ssi/rockets-irec',
    commit: '336746a74845c1d72cb5ac3dcdccf55bb72458fc',
    inputs: [
      { path: 'Trajectory_Sims/Open_Rocket/Test Launches/IREC_30K_4in_Launch2a.ork', name: 'IREC_30K_4in_Launch2a.ork' },
      { path: 'Trajectory_Sims/official_irec_flights/Flight 2/IREC_30K_4in_Launch2a.ork', name: 'Flight2_IREC_30K_4in_Launch2a.ork' },
      { path: 'Trajectory_Sims/Open_Rocket/Test Launches/IREC_30K_4in_Launch3b_M2500.ork' },
      { path: 'Trajectory_Sims/RASAero/Test Launches/IREC_30K_4in_Launch3b.CDX1' },
      { path: 'Drag_Fin/Motors/AeroTech_M2500.eng' },
    ],
    outcomes: [
      { path: 'Avionics/Flight_Data/FAR_2017-4-15/FAR_4-15-17_Strato.csv' },
      { path: 'Avionics/Flight_Data/FAR_2017-4-15/FAR_4-15-17_Raven.csv' },
      { path: 'Avionics/Flight_Data/FAR_2017-5-20/FAR_2017-5-20_Strato.pf2' },
      { path: 'Avionics/Flight_Data/FAR_2017-5-20/FAR_2017-5-20_Skybass/bmp.csv' },
    ],
  },
  {
    id: 'B14-EPFL-Wildhorn-2022',
    source: 'M0WW0M/European-FlightData',
    commit: '7b8ade67b0a4bcb3890128897433bdf8a9e40958',
    inputs: [
      { path: 'EPFL/Wildhorn - 2022/Simulation_Data/Simulations_OpenRocket-Beta_EPFL_ROCKET_TEAM_12.ork' },
      { path: 'EPFL/Wildhorn - 2022/Simulation_Data/Simulations_RASAero_EPFL_ROCKET_TEAM_12.CDX1' },
      { path: 'EPFL/Wildhorn - 2022/Simulation_Data/README.txt' },
    ],
    outcomes: [
      { path: 'EPFL/Wildhorn - 2022/SRAD_Telemetry_Logging_Data/Wildhorn_Telemetry_RAW.csv' },
    ],
  },
  {
    id: 'B10-Reserve-NASA-SLI-2026',
    source: 'saividyud/NASA_25-26_Rocket_Simulations',
    commit: '5ec2189860f108cb7411d37641159bb40b4887e4',
    inputs: [
      { path: 'Monte Carlo Sims FRR/NASA 25-26 FRR Rocket FINAL (1.444lbs Ballast).ork' },
      { path: 'Monte Carlo Sims FRR/NASA 25-26 March 29th FINALIZED (0.584lbs Ballast).ork' },
      { path: 'Monte Carlo Sims FRR/NASA 25-26 THE FINAL OPENROCKET (1.34bs Ballast).ork' },
      { path: 'Monte Carlo Sims FRR/Full Scale Test Flight.ork' },
      { path: 'Rocket EOM Solver/AeroTech_L1940X.eng' },
    ],
    outcomes: [
      { path: 'Full Scale Flight Analysis/Full Scale Flight 1.csv' },
      { path: 'Full Scale Flight Analysis/flight data.csv' },
      { path: 'Full Scale Flight Analysis 2/Primary Flight Data 3.csv' },
      { path: 'Full Scale Flight Analysis 2/Secondary Flight Data 3.csv' },
      { path: 'Full Scale Flight Analysis 3/Primary Flight Data 3.csv' },
      { path: 'Full Scale Flight Analysis 3/Secondary Flight Data 3.csv' },
    ],
  },
];

const manifest = {
  harvestedAt: new Date().toISOString(),
  inputsRoot,
  sealedRoot,
  vehicles: [],
};

for (const v of VEHICLES) {
  const inDir = join(inputsRoot, v.id);
  const sealDir = join(sealedRoot, v.id);
  await mkdir(inDir, { recursive: true });
  await mkdir(sealDir, { recursive: true });
  const inputs = [];
  const sealed = [];
  for (const item of v.inputs) {
    const repo = item.repo ?? v.source;
    const commit = item.commit ?? v.commit;
    const { buf, lfsOid } = await fetchBlob(repo, commit, item.path);
    const name = item.name ?? item.path.split('/').pop().replace(/[^A-Za-z0-9._-]+/g, '_');
    await writeFile(join(inDir, name), buf);
    inputs.push({ repo, commit, path: item.path, file: name, bytes: buf.length, sha256: sha256(buf), lfsOid });
  }
  for (const item of v.outcomes) {
    const repo = item.repo ?? v.source;
    const commit = item.commit ?? v.commit;
    const { buf, lfsOid } = await fetchBlob(repo, commit, item.path);
    const name = item.path.replace(/[^A-Za-z0-9._-]+/g, '_');
    const file = join(sealDir, name);
    await writeFile(file, buf);
    await chmod(file, 0o400);
    sealed.push({ repo, commit, path: item.path, file: name, bytes: buf.length, sha256: sha256(buf), lfsOid });
  }
  manifest.vehicles.push({ id: v.id, source: v.source, commit: v.commit, inputs, sealed });
  console.log(`${v.id} (${v.source}@${v.commit.slice(0, 10)}): ${inputs.length} inputs, ${sealed.length} sealed outcomes (0400)`);
}

await writeFile(manifestPath, JSON.stringify(manifest, null, 2));
console.log(`Manifest written to ${manifestPath}`);
