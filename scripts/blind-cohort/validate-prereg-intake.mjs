#!/usr/bin/env node
/**
 * Outcome-Blind Pre-Registration Intake Validator for Future Blind Cohorts.
 *
 * Screens candidate hardware telemetry logs BEFORE sealing a blind-cohort
 * manifest so corrupted/non-hardware files never contaminate a frozen cohort:
 *   1. Rejects OpenRocket / RockSim / simulator-exported CSVs (by header,
 *      comment signature, simulation-only column names, or filename).
 *   2. Rejects zero-launch standby / bench logs (flat altitude/pressure trace
 *      with < 5 m total excursion or < 10 valid samples).
 *   3. Rejects duplicate SHA-256 overlaps against prior cohort manifests or
 *      within the same candidate batch.
 *
 * Outcome-blind contract:
 * - NEVER emits, logs, or returns apogee, peak velocity, descent rate,
 *   touchdown coordinates, or any flight-outcome metric.
 * - Reports ONLY binary/categorical intake verdicts and SHA-256 custody hashes.
 *
 * CLI usage:
 *   node scripts/blind-cohort/validate-prereg-intake.mjs <candidate-manifest.json> \
 *     [--prior <prior-manifest-1.json> ...] [--json]
 */

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const MAX_TELEMETRY_BYTES = 50 * 1024 * 1024;
export const MIN_TELEMETRY_SAMPLES = 10;
export const MIN_LAUNCH_EXCURSION_M = 5.0;
export const MIN_LAUNCH_PRESSURE_DROP_PA = 60.0;

const SIMULATOR_COMMENT_PATTERNS = [
  /^\s*#\s*openrocket\b/i,
  /^\s*#\s*simulation\s+\d+/i,
  /^\s*#\s*event\s+(launch|ignition|burnout|apogee|ground_hit|recovery_device_deployment)\s+occurred/i,
  /^\s*#\s*rocksim\b/i,
  /^\s*#\s*rasaero\b/i,
  /^\s*#\s*astraea\s+sim/i,
];

const SIMULATOR_ONLY_COLUMNS = [
  'stability margin calibers',
  'angle of attack',
  'reynolds number',
  'drag coefficient',
  'friction drag coefficient',
  'pressure drag coefficient',
  'base drag coefficient',
  'normal force coefficient',
  'pitch moment coefficient',
  'cp location',
  'cg location',
  'reference length',
  'reference area',
  'wind direction',
  'coriolis acceleration',
];

const SIMULATOR_FILENAME_PATTERNS = [
  /(?:^|[-_.])or[-_]?export(?:\.|$)/i,
  /(?:^|[-_.])openrocket(?:\.|[-_]|$)/i,
  /(?:^|[-_.])rocksim[-_]?sim(?:\.|[-_]|$)/i,
  /(?:^|[-_.])sim[-_]?export(?:\.|$)/i,
];

const ALT_COL_PATTERNS = [
  /^alt(?:itude)?(?:[_\s([]|$)/i,
  /^height(?:[_\s([]|$)/i,
  /^agl(?:[_\s([]|$)/i,
  /^baro[_\s]?alt/i,
  /^elevation(?:[_\s([]|$)/i,
  /^gps[_\s]?alt/i,
];

const ALT_FEET_PATTERNS = [/\(ft\)|\[ft\]|\(feet\)|_ft$|_feet$|feet/i];

const PRESS_COL_PATTERNS = [
  /^press(?:ure)?(?:[_\s([]|$)/i,
  /^baro[_\s]?press/i,
  /^static[_\s]?press/i,
];

export function sha256Buffer(buf) {
  return createHash('sha256').update(buf).digest('hex');
}

function splitCsvRow(line) {
  const out = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',' || ch === ';' || ch === '\t') {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

/**
 * Recursively collect all telemetry/log SHA-256 digests from prior cohort
 * manifest JSON objects. Returns a Map<sha256Hex, Set<sourceLabel>>.
 */
export function collectPriorTelemetryHashes(priorManifests) {
  const index = new Map();
  const add = (hex, label) => {
    if (typeof hex !== 'string') return;
    const norm = hex.trim().toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(norm)) return;
    if (!index.has(norm)) index.set(norm, new Set());
    index.get(norm).add(label);
  };

  const HASH_KEYS = new Set([
    'telemetrySha256',
    'sealedLogSha256',
    'logSha256',
    'hardwareLogSha256',
    'primaryLogSha256',
    'secondaryLogSha256',
  ]);

  const walk = (node, label) => {
    if (node === null || node === undefined || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const item of node) walk(item, label);
      return;
    }
    const localId = typeof node.id === 'string'
      ? `${label}:${node.id}`
      : typeof node.flightId === 'string'
        ? `${label}:${node.flightId}`
        : label;
    for (const [k, v] of Object.entries(node)) {
      if (HASH_KEYS.has(k) && typeof v === 'string') {
        add(v, localId);
      } else if (
        k === 'sha256'
        && typeof v === 'string'
        && (typeof node.kind === 'string' && /log|telemetry|altim|gps/i.test(node.kind)
          || typeof node.file === 'string' && /telemetry|log|sealed/i.test(node.file)
          || typeof node.path === 'string' && /telemetry|log|sealed/i.test(node.path))
      ) {
        add(v, localId);
      } else if (v && typeof v === 'object') {
        walk(v, localId);
      }
    }
  };

  for (const { label, manifest } of priorManifests) {
    walk(manifest, label);
  }
  return index;
}

/**
 * Outcome-blind structural inspection of one telemetry candidate payload.
 * Never returns numeric flight outcomes (apogee, speed, landing coords).
 */
export function classifyTelemetryCandidate({ fileName, buffer }) {
  const rejections = [];
  const base = basename(fileName || 'unknown');

  if (!buffer || buffer.byteLength === 0) {
    return {
      telemetrySha256: sha256Buffer(Buffer.alloc(0)),
      rejections: [{ code: 'empty-file', reason: `Telemetry file "${base}" is empty.` }],
    };
  }
  if (buffer.byteLength > MAX_TELEMETRY_BYTES) {
    return {
      telemetrySha256: sha256Buffer(buffer),
      rejections: [{ code: 'oversized-file', reason: `Telemetry file "${base}" exceeds ${MAX_TELEMETRY_BYTES / (1024 * 1024)} MB intake cap.` }],
    };
  }

  const telemetrySha256 = sha256Buffer(buffer);

  // 1. Filename simulator check
  if (SIMULATOR_FILENAME_PATTERNS.some((re) => re.test(base))) {
    rejections.push({
      code: 'simulator-csv',
      reason: `Filename "${base}" matches a simulator export pattern (OpenRocket/RockSim); hardware flight telemetry is required.`,
    });
  }

  const text = buffer.toString('utf8').replace(/^\uFEFF/, '');
  const lines = text.split(/\r?\n/);

  // 2. Comment & preamble simulator signature check
  let simCommentDetected = false;
  for (let i = 0; i < Math.min(lines.length, 200); i++) {
    const line = lines[i];
    if (SIMULATOR_COMMENT_PATTERNS.some((re) => re.test(line))) {
      simCommentDetected = true;
      break;
    }
  }
  if (simCommentDetected) {
    rejections.push({
      code: 'simulator-csv',
      reason: `File "${base}" contains OpenRocket/RockSim simulator metadata comments; hardware flight telemetry is required.`,
    });
  }

  // Locate header row (handles `#`-prefixed Altus Metrum headers and plain CSV headers)
  let headerIdx = -1;
  let headerCells = [];
  for (let i = 0; i < Math.min(lines.length, 100); i++) {
    const trimmed = lines[i].trim();
    if (!trimmed) continue;
    const isHash = trimmed.startsWith('#');
    const candidate = isHash ? trimmed.slice(1).trim() : trimmed;
    if (!candidate) continue;
    const cells = splitCsvRow(candidate);
    if (cells.length < 2) continue;
    const lower = cells.map((c) => c.toLowerCase());
    const hasAlpha = lower.some((c) => /[a-z]/i.test(c));
    if (!hasAlpha) {
      // Headerless numeric CSV
      if (!isHash) break;
      continue;
    }
    const looksLikeSimHeader = lower.some((c) => SIMULATOR_ONLY_COLUMNS.some((s) => c.includes(s)));
    const hasAltOrPress = lower.some((c) => ALT_COL_PATTERNS.some((re) => re.test(c)) || PRESS_COL_PATTERNS.some((re) => re.test(c)));
    if (looksLikeSimHeader || hasAltOrPress) {
      headerIdx = i;
      headerCells = lower;
      break;
    }
  }

  if (headerCells.length > 0) {
    const simCols = headerCells.filter((c) => SIMULATOR_ONLY_COLUMNS.some((s) => c.includes(s)));
    if (simCols.length >= 2) {
      rejections.push({
        code: 'simulator-csv',
        reason: `File "${base}" contains simulator-only aerodynamic/stability columns (${simCols.slice(0, 3).join(', ')}); hardware flight telemetry is required.`,
      });
    }
  }

  // 3. Zero-launch / standby check (strictly outcome-blind: never exposes peak values)
  const altColIdx = headerCells.findIndex((c) => ALT_COL_PATTERNS.some((re) => re.test(c)));
  const altIsFeet = altColIdx >= 0 && ALT_FEET_PATTERNS.some((re) => re.test(headerCells[altColIdx]));
  const pressColIdx = headerCells.findIndex((c) => PRESS_COL_PATTERNS.some((re) => re.test(c)));

  let validRows = 0;
  let minAltM = Infinity;
  let maxAltM = -Infinity;
  let minPressPa = Infinity;
  let maxPressPa = -Infinity;

  const startRow = headerIdx >= 0 ? headerIdx + 1 : 0;
  for (let i = startRow; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith(';')) continue;
    const cells = splitCsvRow(trimmed);
    if (cells.length < 2) continue;

    let rowHasSignal = false;
    if (altColIdx >= 0 && altColIdx < cells.length) {
      const raw = Number(cells[altColIdx]);
      if (Number.isFinite(raw)) {
        const altM = altIsFeet ? raw * 0.3048 : raw;
        if (altM < minAltM) minAltM = altM;
        if (altM > maxAltM) maxAltM = altM;
        rowHasSignal = true;
      }
    } else if (headerIdx === -1) {
      // Headerless CSV: column 1 is altitude
      const raw = Number(cells[1]);
      if (Number.isFinite(raw)) {
        if (raw < minAltM) minAltM = raw;
        if (raw > maxAltM) maxAltM = raw;
        rowHasSignal = true;
      }
    }
    if (pressColIdx >= 0 && pressColIdx < cells.length) {
      const p = Number(cells[pressColIdx]);
      if (Number.isFinite(p) && p > 0) {
        // Handle hPa/mbar vs Pa heuristically without reporting any value
        const pa = p < 2000 ? p * 100 : p;
        if (pa < minPressPa) minPressPa = pa;
        if (pa > maxPressPa) maxPressPa = pa;
        rowHasSignal = true;
      }
    }
    if (rowHasSignal) validRows++;
  }

  if (validRows < MIN_TELEMETRY_SAMPLES) {
    rejections.push({
      code: 'insufficient-samples',
      reason: `File "${base}" has fewer than ${MIN_TELEMETRY_SAMPLES} valid altitude/pressure samples.`,
    });
  } else {
    const hasAltExcursion = Number.isFinite(minAltM) && Number.isFinite(maxAltM) && (maxAltM - minAltM) >= MIN_LAUNCH_EXCURSION_M;
    const hasPressExcursion = Number.isFinite(minPressPa) && Number.isFinite(maxPressPa) && (maxPressPa - minPressPa) >= MIN_LAUNCH_PRESSURE_DROP_PA;
    if (!hasAltExcursion && !hasPressExcursion) {
      rejections.push({
        code: 'zero-launch-standby',
        reason: `File "${base}" shows no flight excursion above standby threshold (possible bench/pad-only standby log).`,
      });
    }
  }

  // Deduplicate identical rejection codes while preserving clear order
  const unique = [];
  const seenCodes = new Set();
  for (const r of rejections) {
    if (seenCodes.has(r.code)) continue;
    seenCodes.add(r.code);
    unique.push(r);
  }

  return { telemetrySha256, rejections: unique };
}

/**
 * Validate a batch of candidate pre-registration entries against structural
 * intake gates and prior cohort manifests.
 *
 * Each entry: `{ id: string, telemetryPath?: string, fileName?: string, buffer?: Buffer }`.
 */
export function validatePreregIntake(candidates, priorManifests = []) {
  const priorHashes = collectPriorTelemetryHashes(priorManifests);
  const seenInBatch = new Map();
  const entries = [];

  for (const cand of candidates) {
    const flightId = cand.id ?? basename(cand.telemetryPath ?? cand.fileName ?? 'unknown');
    let buffer = cand.buffer ?? null;
    const fileName = cand.fileName ?? (cand.telemetryPath ? basename(cand.telemetryPath) : flightId);

    if (buffer === null) {
      if (!cand.telemetryPath || !existsSync(cand.telemetryPath)) {
        entries.push({
          flightId,
          fileName,
          status: 'reject',
          telemetrySha256: null,
          rejections: [{ code: 'missing-file', reason: `Telemetry file "${fileName}" does not exist.` }],
        });
        continue;
      }
      const st = statSync(cand.telemetryPath);
      if (st.size > MAX_TELEMETRY_BYTES) {
        entries.push({
          flightId,
          fileName,
          status: 'reject',
          telemetrySha256: null,
          rejections: [{ code: 'oversized-file', reason: `Telemetry file "${fileName}" exceeds ${MAX_TELEMETRY_BYTES / (1024 * 1024)} MB intake cap.` }],
        });
        continue;
      }
      buffer = readFileSync(cand.telemetryPath);
    }

    const { telemetrySha256, rejections } = classifyTelemetryCandidate({ fileName, buffer });
    const allRejections = [...rejections];

    if (priorHashes.has(telemetrySha256)) {
      const priorRefs = [...priorHashes.get(telemetrySha256)].sort().join(', ');
      allRejections.push({
        code: 'duplicate-sha256-prior',
        reason: `Telemetry SHA-256 (${telemetrySha256.slice(0, 12)}…) duplicates prior cohort manifest entry (${priorRefs}).`,
      });
    } else if (seenInBatch.has(telemetrySha256)) {
      allRejections.push({
        code: 'duplicate-sha256-within-batch',
        reason: `Telemetry SHA-256 (${telemetrySha256.slice(0, 12)}…) duplicates candidate "${seenInBatch.get(telemetrySha256)}" in the same batch.`,
      });
    } else {
      seenInBatch.set(telemetrySha256, flightId);
    }

    entries.push({
      flightId,
      fileName,
      status: allRejections.length === 0 ? 'pass' : 'reject',
      telemetrySha256,
      rejections: allRejections,
    });
  }

  const passed = entries.filter((e) => e.status === 'pass').length;
  const rejected = entries.length - passed;
  return {
    outcomeBlind: true,
    totalCandidates: entries.length,
    passed,
    rejected,
    ok: rejected === 0 && entries.length > 0,
    entries,
  };
}

function runCli() {
  const argv = process.argv.slice(2);
  const manifestPath = argv.find((a) => !a.startsWith('--'));
  const jsonMode = argv.includes('--json');
  const priorPaths = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--prior' && argv[i + 1]) {
      priorPaths.push(argv[i + 1]);
      i++;
    }
  }
  if (!manifestPath) {
    console.error('Usage: node scripts/blind-cohort/validate-prereg-intake.mjs <candidate-manifest.json> [--prior <prior.json> ...] [--json]');
    process.exit(2);
  }
  const raw = JSON.parse(readFileSync(resolve(manifestPath), 'utf8'));
  const list = Array.isArray(raw) ? raw : (raw.flights ?? raw.candidates ?? []);
  const candidates = list.map((item) => ({
    id: item.id ?? item.flightId,
    telemetryPath: item.sealedLog ?? item.telemetryPath ?? item.telemetryFile ?? item.inputs?.sealedLog,
  }));
  const priors = priorPaths.map((p) => ({
    label: basename(p),
    manifest: JSON.parse(readFileSync(resolve(p), 'utf8')),
  }));
  const report = validatePreregIntake(candidates, priors);
  if (jsonMode) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(`Pre-registration intake validation (outcome-blind): ${report.passed}/${report.totalCandidates} passed, ${report.rejected} rejected`);
    for (const e of report.entries) {
      const tag = e.status === 'pass' ? 'PASS  ' : 'REJECT';
      console.log(`  [${tag}] ${e.flightId} (${e.fileName}) sha256=${e.telemetrySha256 ? e.telemetrySha256.slice(0, 12) : 'none'}`);
      for (const r of e.rejections) console.log(`           - ${r.code}: ${r.reason}`);
    }
  }
  process.exit(report.ok ? 0 : 1);
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  runCli();
}
