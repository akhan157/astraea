// Wave 3 Pre-Sealed Blind Cohort B28–B30 Harvester
// Downloads design inputs (.ork/.rse/.eng) to quarantine/b28-inputs/ and seals raw
// flight telemetry logs directly to quarantine/b28-sealed/ with SHA-256 + chmod 0400
// BEFORE any prediction is run or any flight log is read.
import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { chmod, mkdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';

const root = resolve(new URL('../..', import.meta.url).pathname);
const qRoot = process.env.B28_QUARANTINE_ROOT ?? join(homedir(), 'rocketry-data/quarantine');
const inputsDir = join(qRoot, 'b28-inputs');
const sealedDir = join(qRoot, 'b28-sealed');
const manifestPath = join(root, 'docs/internal/2.1-validation/B28-B30-SEALED-MANIFEST.json');

const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

async function fetchGhBlob(repo, repoPath) {
  const encoded = repoPath.split('/').map(encodeURIComponent).join('/');
  const metaJson = execFileSync('gh', ['api', `repos/${repo}/contents/${encoded}`], { encoding: 'utf8', maxBuffer: 50 * 1024 * 1024 });
  const meta = JSON.parse(metaJson);
  let buf;
  if (meta.content) {
    buf = Buffer.from(meta.content, 'base64');
  } else if (meta.download_url) {
    const res = await fetch(meta.download_url, { headers: { 'User-Agent': 'AstraeaBlindHarvester/2.1' } });
    if (!res.ok) throw new Error(`HTTP ${res.status} fetching ${meta.download_url}`);
    buf = Buffer.from(await res.arrayBuffer());
  } else {
    throw new Error(`No content or download_url for ${repo}:${repoPath}`);
  }
  return { buf, shaGit: meta.sha, url: meta.html_url };
}

async function fetchThrustCurveEng(designation, manufacturer) {
  const sRes = await fetch('https://www.thrustcurve.org/api/v1/search.json', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ commonName: designation, manufacturer, maxResults: 5 }),
  });
  if (!sRes.ok) throw new Error(`ThrustCurve search HTTP ${sRes.status} for ${designation}`);
  const sData = await sRes.json();
  const hit = sData.results?.[0];
  if (!hit?.motorId) throw new Error(`No ThrustCurve motorId found for ${manufacturer} ${designation}`);
  const dRes = await fetch('https://www.thrustcurve.org/api/v1/download.json', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ motorId: hit.motorId, data: 'file', format: 'RASP' }),
  });
  if (!dRes.ok) throw new Error(`ThrustCurve download HTTP ${dRes.status} for ${designation}`);
  const dData = await dRes.json();
  const file = dData.results?.find((r) => r.format === 'RASP' && r.data) ?? dData.results?.[0];
  if (!file?.data) throw new Error(`No RASP data returned for ${designation}`);
  return { buf: Buffer.from(file.data, 'base64'), motorId: hit.motorId, designation: hit.designation };
}

async function saveFile(dest, buf, mode = null) {
  await mkdir(dirname(dest), { recursive: true });
  await writeFile(dest, buf);
  if (mode !== null) await chmod(dest, mode);
  return { bytes: buf.length, sha256: sha256(buf) };
}

const INPUT_SPECS = [
  { id: 'B28-SpaceTeam-uHoubolt', repo: 'SpaceTeam/uHoubolt', path: 'Simulation_OpenRocket/Team25_Open RocketProject_v1.0.ork', local: 'B28-SpaceTeam-uHoubolt/Team25_Open_RocketProject_v1.0.ork' },
  { id: 'B28-SpaceTeam-uHoubolt', repo: 'SpaceTeam/uHoubolt', path: 'Simulation_OpenRocket/Amalia_8s_EuRoC_new.rse', local: 'B28-SpaceTeam-uHoubolt/Amalia_8s_EuRoC_new.rse' },
  { id: 'B29-EPFL-Hermes2', repo: 'EPFLRocketTeam/SupersonicTestRocket', path: 'open_rocket/Hermes 2/v1_cernier.ork', local: 'B29-EPFL-Hermes2/v1_cernier.ork' },
  { id: 'B29-EPFL-Hermes2', repo: 'EPFLRocketTeam/SupersonicTestRocket', path: 'open_rocket/Hermes 2/v4_cernier_changing_lengths.ork', local: 'B29-EPFL-Hermes2/v4_cernier_changing_lengths.ork' },
  { id: 'B30-UNHSEDS-Aether', repo: 'Maeswoon/UNHSEDS', path: 'Archive/Engineering/2017-2018/Openrockets/Aether 3.ork', local: 'B30-UNHSEDS-Aether/Aether_3.ork' },
  { id: 'B30-UNHSEDS-Aether', repo: 'Maeswoon/UNHSEDS', path: 'Archive/Engineering/2017-2018/Openrockets/Aether 4.ork', local: 'B30-UNHSEDS-Aether/Aether_4.ork' },
];

const SEALED_SPECS = [
  { id: 'B28-SpaceTeam-uHoubolt', repo: 'SpaceTeam/uHoubolt', path: 'FlightData_EuRoC2022/Eggtimer TRS/LOG00077.csv', local: 'B28-SpaceTeam-uHoubolt/Eggtimer_LOG00077.csv' },
  { id: 'B28-SpaceTeam-uHoubolt', repo: 'SpaceTeam/uHoubolt', path: 'FlightData_EuRoC2022/SRAD Avionics/rcu_export.csv', local: 'B28-SpaceTeam-uHoubolt/SRAD_rcu_export.csv' },
  { id: 'B29-EPFL-Hermes2', repo: 'EPFLRocketTeam/SupersonicTestRocket', path: 'data_logs/Hermes_supersonicFlight_Cernier[09.10.2021]-RAW/RSC_pressure_1.csv', local: 'B29-EPFL-Hermes2/Cernier_RSC_pressure_1.csv' },
  { id: 'B29-EPFL-Hermes2', repo: 'EPFLRocketTeam/SupersonicTestRocket', path: 'data_logs/Hermes_supersonicFlight_Cernier[09.10.2021]-RAW/out_0.csv', local: 'B29-EPFL-Hermes2/Cernier_out_0.csv' },
  { id: 'B30a-UNHSEDS-Aether3', repo: 'Maeswoon/UNHSEDS', path: 'Archive/Engineering/2017-2018/Matlab/Aether3/Aether3Matlab/Aether3opendata.csv', local: 'B30-UNHSEDS-Aether/Aether3opendata.csv' },
  { id: 'B30b-UNHSEDS-Aether4', repo: 'Maeswoon/UNHSEDS', path: 'Archive/Engineering/2017-2018/Matlab/Aether4/Aether4 Flight Data.csv', local: 'B30-UNHSEDS-Aether/Aether4_Flight_Data.csv' },
];

const MOTOR_SPECS = [
  { designation: 'I600R', manufacturer: 'AeroTech', local: 'motors/AeroTech_I600R.eng' },
  { designation: 'G125', manufacturer: 'Cesaroni', local: 'motors/Cesaroni_G125-RL.eng' },
  { designation: 'G54', manufacturer: 'Cesaroni', local: 'motors/Cesaroni_G54-RL.eng' },
];

const manifest = {
  cohort: 'B28-B30',
  sealedAtUtc: new Date().toISOString(),
  custodyMode: 'automated-self-custody-chmod-0400',
  inputs: [],
  motors: [],
  sealedOutcomes: [],
};

for (const s of INPUT_SPECS) {
  const { buf, shaGit, url } = await fetchGhBlob(s.repo, s.path);
  const info = await saveFile(join(inputsDir, s.local), buf);
  manifest.inputs.push({ ...s, ...info, shaGit, url });
  console.log(`[input]  ${s.local} (${info.bytes} B, sha256=${info.sha256.slice(0, 12)})`);
}

for (const m of MOTOR_SPECS) {
  const { buf, motorId, designation } = await fetchThrustCurveEng(m.designation, m.manufacturer);
  const info = await saveFile(join(inputsDir, m.local), buf);
  manifest.motors.push({ ...m, motorId, matchedDesignation: designation, ...info });
  console.log(`[motor]  ${m.local} (${designation}, ${info.bytes} B, sha256=${info.sha256.slice(0, 12)})`);
}

for (const s of SEALED_SPECS) {
  const { buf, shaGit, url } = await fetchGhBlob(s.repo, s.path);
  const dest = join(sealedDir, s.local);
  // Write and immediately seal chmod 0400 without inspecting any contents.
  const info = await saveFile(dest, buf, 0o400);
  manifest.sealedOutcomes.push({ ...s, ...info, shaGit, url, mode: '0400' });
  console.log(`[SEALED] ${s.local} (${info.bytes} B, mode=0400, sha256=${info.sha256.slice(0, 12)})`);
}

await mkdir(dirname(manifestPath), { recursive: true });
await writeFile(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
console.log(`Manifest written: ${manifestPath}`);
