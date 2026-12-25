// Wave 3 Pre-Sealed Blind Cohort B31 Harvester (prs2026/Procyon — Relapse two-stage high-Mach)
// Downloads ONLY design inputs (.ork) to b31-inputs/ and seals raw Raven flight telemetry
// untouched (chmod 0400) into b31-sealed/ with SHA-256 manifest BEFORE any prediction.
import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { mkdir, writeFile, chmod } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';

const root = resolve(new URL('../..', import.meta.url).pathname);
const qRoot = process.env.B31_QUARANTINE_ROOT ?? join(homedir(), 'rocketry-data/quarantine');
const inDir = join(qRoot, 'b31-inputs');
const sealDir = join(qRoot, 'b31-sealed');
const manifestPath = join(root, 'docs/internal/2.1-validation/B31-SEALED-MANIFEST.json');

const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

function fetchRaw(repo, commit, path) {
  const encoded = path.split('/').map(encodeURIComponent).join('/');
  const url = `https://raw.githubusercontent.com/${repo}/${commit}/${encoded}`;
  return execFileSync('curl', ['-fsSL', url], { maxBuffer: 64 * 1024 * 1024 });
}

const repo = 'prs2026/Procyon';
const commit = execFileSync('gh', ['api', `repos/${repo}/commits/HEAD`, '--jq', '.sha'], { encoding: 'utf8' }).trim();

const inputs = [
  { id: 'B31-Procyon-Relapse', path: 'sim files/relapse.ork', local: 'B31-Procyon-Relapse/relapse.ork' },
  { id: 'B31-Procyon-Relapse', path: 'sim files/relapsebooster.ork', local: 'B31-Procyon-Relapse/relapsebooster.ork' },
  { id: 'B31-Procyon-Relapse', path: 'sim files/relap sustainer.ork', local: 'B31-Procyon-Relapse/relap_sustainer.ork' },
];

const sealedOutcomes = [
  { id: 'B31-Procyon-Relapse', path: 'flight logs/relapse flight 1/raven low rate log.txt', local: 'B31-Procyon-Relapse/raven_low_rate_log.txt' },
  { id: 'B31-Procyon-Relapse', path: 'flight logs/relapse flight 1/raven high rate data.txt', local: 'B31-Procyon-Relapse/raven_high_rate_data.txt' },
  { id: 'B31-Procyon-Relapse', path: 'flight logs/relapse flight 1/COM10_2025_06_23.13.46.48.466.txt', local: 'B31-Procyon-Relapse/COM10_134648.txt' },
  { id: 'B31-Procyon-Relapse', path: 'flight logs/relapse flight 1/COM10_2025_06_23.13.48.05.059.txt', local: 'B31-Procyon-Relapse/COM10_134805.txt' },
];

const inputRecords = [];
for (const item of inputs) {
  const buf = fetchRaw(repo, commit, item.path);
  const out = join(inDir, item.local);
  await mkdir(dirname(out), { recursive: true });
  await writeFile(out, buf);
  inputRecords.push({ ...item, repo, commit, bytes: buf.length, sha256: sha256(buf) });
  console.log(`INPUT  ${item.local} (${buf.length} B) sha256=${sha256(buf).slice(0, 12)}`);
}

const sealedRecords = [];
for (const item of sealedOutcomes) {
  const buf = fetchRaw(repo, commit, item.path);
  const out = join(sealDir, item.local);
  await mkdir(dirname(out), { recursive: true });
  try { await chmod(out, 0o600); } catch {}
  await writeFile(out, buf);
  await chmod(out, 0o400);
  sealedRecords.push({ ...item, repo, commit, bytes: buf.length, sha256: sha256(buf) });
  console.log(`SEALED ${item.local} (${buf.length} B) sha256=${sha256(buf).slice(0, 12)} [chmod 0400]`);
}

await writeFile(manifestPath, JSON.stringify({
  cohort: 'B31',
  sealedAtUtc: new Date().toISOString(),
  protocol: 'Pre-sealed blind harvest: raw Raven flight logs downloaded directly to chmod 0400 quarantine without inspection prior to prediction commit.',
  inputs: inputRecords,
  sealedOutcomes: sealedRecords,
}, null, 2) + '\n');
console.log(`Wrote ${manifestPath}`);
