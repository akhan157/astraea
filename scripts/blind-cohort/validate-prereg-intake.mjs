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
import { basename, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const MAX_TELEMETRY_BYTES = 50 * 1024 * 1024;
export const MIN_TELEMETRY_SAMPLES = 10;
export const MIN_LAUNCH_EXCURSION_M = 5.0;
export const MIN_LAUNCH_PRESSURE_DROP_PA = 60.0;
export const MIN_EXCURSION_SAMPLES = 3;

const SIMULATOR_COMMENT_PATTERNS = [
  /^\s*#\s*openrocket\b/i,
  /^\s*#\s*simulation\s+\d+/i,
  /^\s*#\s*event\s+(launch|ignition|burnout|apogee|ground_hit|recovery_device_deployment)\s+occurred/i,
  /^\s*#\s*rocksim\b/i,
  /^\s*#\s*rasaero\b/i,
  /^\s*#\s*astraea\s+sim/i,
];

const SIMULATOR_ONLY_SUBSTRINGS = [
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
  'coriolis acceleration',
  'dynamic_pressure_pa',
  'stability_margin',
];

const SIMULATOR_ONLY_EXACT_COLS = new Set([
  'aoa_deg',
  'aoa',
  'thrust_n',
  'drag_n',
  'cd',
  'cn',
  'cm',
  'cp_m',
  'cg_m',
]);

function isSimulatorOnlyColumn(colLower) {
  const norm = colLower.trim();
  if (SIMULATOR_ONLY_EXACT_COLS.has(norm)) return true;
  return SIMULATOR_ONLY_SUBSTRINGS.some((s) => norm.includes(s));
}

function maxConsecutive(values, predicate) {
  let best = 0;
  let cur = 0;
  for (const v of values) {
    if (predicate(v)) {
      cur++;
      if (cur > best) best = cur;
    } else {
      cur = 0;
    }
  }
  return best;
}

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

const NON_TELEMETRY_HASH_KEYS = new Set([
  'engineSha256',
  'publishedEngineSha256',
  'engineWasmSha256',
  'wasmSha256',
  'motorSha256',
  'designSha256',
  'weatherSha256',
  'manifestSha256',
  'preregSha256',
  'predictionsSha256',
  'bundleSha256',
]);

export function sha256Buffer(buf) {
  return createHash('sha256').update(buf).digest('hex');
}

function parseStrictNumber(raw) {
  if (typeof raw !== 'string') return NaN;
  const trimmed = raw.trim();
  if (trimmed === '') return NaN;
  const v = Number(trimmed);
  return Number.isFinite(v) ? v : NaN;
}

function medianOf(values) {
  if (values.length === 0) return NaN;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : 0.5 * (sorted[mid - 1] + sorted[mid]);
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
 * Recursively collect all telemetry/artifact SHA-256 digests from prior cohort
 * manifest JSON objects (supporting `sealed`, `sealedOutcomes`, `vehicles[].sealed`,
 * `inputs`, `flights`, and explicit `*Sha256` fields across B1–B38 schemas).
 * Returns a Map<sha256Hex, Set<sourceLabel>>.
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

  const walk = (node, label, parentKey = '') => {
    if (node === null || node === undefined || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const item of node) walk(item, label, parentKey);
      return;
    }
    if (parentKey === 'motors') return;
    const itemTag = typeof node.id === 'string'
      ? node.id
      : typeof node.flightId === 'string'
        ? node.flightId
        : typeof node.file === 'string'
          ? node.file
          : typeof node.local === 'string'
            ? node.local
            : typeof node.path === 'string'
              ? node.path
              : null;
    const localId = itemTag && !label.endsWith(`:${itemTag}`) ? `${label}:${itemTag}` : label;
    for (const [k, v] of Object.entries(node)) {
      if (typeof v === 'string') {
        if (NON_TELEMETRY_HASH_KEYS.has(k)) continue;
        if (/sha256$/i.test(k)) {
          add(v, localId);
        }
      } else if (v && typeof v === 'object') {
        walk(v, localId, k);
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

  // 2. Comment & preamble simulator signature check across entire file (already bounded by MAX_TELEMETRY_BYTES)
  let simCommentDetected = false;
  let simColDetected = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!simCommentDetected && SIMULATOR_COMMENT_PATTERNS.some((re) => re.test(line))) {
      simCommentDetected = true;
    }
    const trimmed = line.trim();
    if (!simColDetected && (trimmed.startsWith('#') || trimmed.startsWith(';'))) {
      const commentCells = splitCsvRow(trimmed.slice(1).trim());
      if (commentCells.length >= 2 && commentCells.some((c) => isSimulatorOnlyColumn(c.toLowerCase()))) {
        simColDetected = true;
      }
    }
  }
  if (simCommentDetected) {
    rejections.push({
      code: 'simulator-csv',
      reason: `File "${base}" contains OpenRocket/RockSim simulator metadata comments; hardware flight telemetry is required.`,
    });
  }

  // Locate header row (handles `#`-prefixed Altus Metrum headers, metadata preambles,
  // plain CSV headers, and headerless numeric CSVs — never capped at 100 comment lines).
  let headerIdx = -1;
  let headerCells = [];
  let headerlessNumeric = false;
  let unrecognizedHeader = false;
  let nonCommentSeen = 0;

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (!trimmed) continue;
    const isHash = trimmed.startsWith('#') || trimmed.startsWith(';');
    const candidate = isHash ? trimmed.slice(1).trim() : trimmed;
    if (!candidate) continue;
    const cells = splitCsvRow(candidate);
    if (cells.length < 2) {
      if (!isHash) {
        nonCommentSeen++;
        if (nonCommentSeen > 20) break;
      }
      continue;
    }
    const lower = cells.map((c) => c.toLowerCase());
    const col0Num = parseStrictNumber(cells[0]);
    const col1Num = parseStrictNumber(cells[1]);
    const rowIsNumeric = Number.isFinite(col0Num) && Number.isFinite(col1Num)
      && cells.every((c) => c === '' || Number.isFinite(parseStrictNumber(c)));
    if (rowIsNumeric) {
      if (!isHash) {
        // Positive identification of headerless numeric input ONLY when no prior
        // non-comment textual header row was seen (e.g. `time_s,temperature_c`).
        if (nonCommentSeen === 0) {
          headerlessNumeric = true;
        }
        break;
      }
      continue;
    }
    const looksLikeSimHeader = lower.some((c) => isSimulatorOnlyColumn(c));
    const hasAltOrPress = lower.some((c) => ALT_COL_PATTERNS.some((re) => re.test(c)) || PRESS_COL_PATTERNS.some((re) => re.test(c)));
    if (looksLikeSimHeader || hasAltOrPress) {
      headerIdx = i;
      headerCells = lower;
      break;
    }
    if (!isHash) {
      nonCommentSeen++;
      // Allow up to 20 non-comment preamble/metadata rows (e.g. `Device,EasyMini`)
      // ONLY if a recognized header follows; otherwise fail closed as unrecognized-header.
      if (nonCommentSeen > 20) {
        unrecognizedHeader = true;
        break;
      }
    }
  }

  if (headerIdx === -1 && !headerlessNumeric && nonCommentSeen > 0) {
    unrecognizedHeader = true;
  }

  if (unrecognizedHeader) {
    rejections.push({
      code: 'unrecognized-header',
      reason: `File "${base}" has a CSV header with no recognized altitude or barometric pressure column.`,
    });
  }

  if (headerCells.some((c) => isSimulatorOnlyColumn(c))) {
    simColDetected = true;
  }

  // 3. Zero-launch / standby check (strictly outcome-blind: never exposes peak values)
  if (!unrecognizedHeader) {
    if (headerIdx === -1 && !headerlessNumeric) {
      rejections.push({
        code: 'insufficient-samples',
        reason: `File "${base}" has fewer than ${MIN_TELEMETRY_SAMPLES} valid altitude/pressure samples.`,
      });
    } else {
      const altColIdx = headerCells.findIndex((c) => ALT_COL_PATTERNS.some((re) => re.test(c)));
      const altIsFeet = altColIdx >= 0 && ALT_FEET_PATTERNS.some((re) => re.test(headerCells[altColIdx]));
      const pressColIdx = headerCells.findIndex((c) => PRESS_COL_PATTERNS.some((re) => re.test(c)));

      const altSamplesM = [];
      const rawPressSamples = [];
      let validRows = 0;

      const startRow = headerIdx >= 0 ? headerIdx + 1 : 0;
      for (let i = startRow; i < lines.length; i++) {
        const trimmed = lines[i].trim();
        if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith(';')) {
          altSamplesM.push(NaN);
          rawPressSamples.push(NaN);
          continue;
        }
        const cells = splitCsvRow(trimmed);
        if (cells.length < 2) {
          altSamplesM.push(NaN);
          rawPressSamples.push(NaN);
          continue;
        }

        let rowHasSignal = false;
        let altValM = NaN;
        let pressVal = NaN;

        if (altColIdx >= 0 && altColIdx < cells.length) {
          const raw = parseStrictNumber(cells[altColIdx]);
          if (Number.isFinite(raw)) {
            altValM = altIsFeet ? raw * 0.3048 : raw;
            rowHasSignal = true;
          }
        } else if (headerlessNumeric) {
          // Headerless numeric CSV: require both column 0 (time) and column 1 (altitude) to be finite numbers
          const tRaw = parseStrictNumber(cells[0]);
          const raw = parseStrictNumber(cells[1]);
          if (Number.isFinite(tRaw) && Number.isFinite(raw)) {
            altValM = raw;
            rowHasSignal = true;
          }
        }
        if (pressColIdx >= 0 && pressColIdx < cells.length) {
          const p = parseStrictNumber(cells[pressColIdx]);
          if (Number.isFinite(p) && p > 0) {
            pressVal = p;
            rowHasSignal = true;
          }
        }

        // Also inspect any non-signal secondary header row (e.g. `# time_s,altitude_m`
        // prepended ahead of a real simulator CSV header) so simulator columns cannot hide.
        if (!rowHasSignal) {
          if (!simColDetected && cells.some((c) => isSimulatorOnlyColumn(c.toLowerCase()))) {
            simColDetected = true;
          }
        }

        // Preserve row boundaries unconditionally (even when every channel on the row is blank)
        // so missing cells always break consecutive excursion runs in single- or multi-channel logs.
        altSamplesM.push(altValM);
        rawPressSamples.push(pressVal);
        if (rowHasSignal) validRows++;
      }

      if (validRows < MIN_TELEMETRY_SAMPLES) {
        rejections.push({
          code: 'insufficient-samples',
          reason: `File "${base}" has fewer than ${MIN_TELEMETRY_SAMPLES} valid altitude/pressure samples.`,
        });
      } else {
        // Infer pressure scale ONCE from initial finite pad baseline so high-altitude hPa (< 200 hPa)
        // never jumps 10x mid-flight.
        const finitePressInit = rawPressSamples.filter(Number.isFinite).slice(0, 5);
        const rawPressBaseline = medianOf(finitePressInit);
        const pressScaleToPa = !Number.isFinite(rawPressBaseline)
          ? 1
          : rawPressBaseline < 200
            ? 1000
            : rawPressBaseline < 2000
              ? 100
              : 1;
        const pressSamplesPa = rawPressSamples.map((p) => (Number.isFinite(p) ? p * pressScaleToPa : NaN));

        // Require >= MIN_EXCURSION_SAMPLES CONSECUTIVE rows with directionally appropriate
        // flight excursion (upward altitude climb >= +5 m OR barometric pressure drop >= 60 Pa)
        // so isolated spikes, blank-bridged spikes, and upward pressure drift cannot spoof a launch.
        const finiteAltInit = altSamplesM.filter(Number.isFinite).slice(0, 5);
        const altBaseline = medianOf(finiteAltInit);
        const maxAltRun = Number.isFinite(altBaseline)
          ? maxConsecutive(altSamplesM, (v) => Number.isFinite(v) && (v - altBaseline) >= MIN_LAUNCH_EXCURSION_M)
          : 0;
        const pressBaselinePa = Number.isFinite(rawPressBaseline) ? rawPressBaseline * pressScaleToPa : NaN;
        const maxPressDropRun = Number.isFinite(pressBaselinePa)
          ? maxConsecutive(pressSamplesPa, (p) => Number.isFinite(p) && (pressBaselinePa - p) >= MIN_LAUNCH_PRESSURE_DROP_PA)
          : 0;

        const hasAltExcursion = maxAltRun >= MIN_EXCURSION_SAMPLES;
        const hasPressExcursion = maxPressDropRun >= MIN_EXCURSION_SAMPLES;
        if (!hasAltExcursion && !hasPressExcursion) {
          rejections.push({
            code: 'zero-launch-standby',
            reason: `File "${base}" shows no sustained flight excursion above standby threshold (possible bench/pad-only standby log).`,
          });
        }
      }
    }
  }

  if (simColDetected) {
    rejections.push({
      code: 'simulator-csv',
      reason: `File "${base}" contains simulator-only aerodynamic/stability columns; hardware flight telemetry is required.`,
    });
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

export function parseCliArgs(argv) {
  let manifestPath = null;
  let jsonMode = false;
  const priorPaths = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--json') {
      jsonMode = true;
    } else if (arg === '--prior') {
      while (i + 1 < argv.length && !argv[i + 1].startsWith('--')) {
        priorPaths.push(argv[++i]);
      }
    } else if (!arg.startsWith('--') && manifestPath === null) {
      manifestPath = arg;
    }
  }
  return { manifestPath, jsonMode, priorPaths };
}

export function resolveTelemetryPathForManifest(manifestPath, rawPath) {
  if (typeof rawPath !== 'string' || rawPath.length === 0) return undefined;
  const manifestDir = dirname(resolve(manifestPath));
  const fromManifest = resolve(manifestDir, rawPath);
  if (existsSync(fromManifest)) return fromManifest;
  return resolve(rawPath);
}

function runCli() {
  const { manifestPath, jsonMode, priorPaths } = parseCliArgs(process.argv.slice(2));
  if (!manifestPath) {
    console.error('Usage: node scripts/blind-cohort/validate-prereg-intake.mjs <candidate-manifest.json> [--prior <prior.json> ...] [--json]');
    process.exit(2);
  }
  const absManifestPath = resolve(manifestPath);
  const raw = JSON.parse(readFileSync(absManifestPath, 'utf8'));
  const list = Array.isArray(raw) ? raw : (raw.flights ?? raw.candidates ?? []);
  const candidates = list.map((item) => ({
    id: item.id ?? item.flightId,
    telemetryPath: resolveTelemetryPathForManifest(
      absManifestPath,
      item.sealedLog ?? item.telemetryPath ?? item.telemetryFile ?? item.inputs?.sealedLog,
    ),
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
