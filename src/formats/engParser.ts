/**
 * Astraea Rocket Motor File Adapters
 * RASP .eng thrust-curve parsing and RockSim .rse XML motor extraction.
 *
 * Both adapters DERIVE totalImpulse, avgThrust, maxThrust, and burnTime from
 * the tabulated thrust curve (trapezoidal integral / curve extrema). Header or
 * nameplate numbers beyond the identifier are never trusted for dynamics: the
 * .eng header's impulse/avg/peak columns are ignored, and the .rse
 * burn-time/avg-thrust/peak-thrust fields are treated as display data only.
 * Geometry and mass ARE taken from the file (mm -> m, g -> kg) and the record
 * is fail-closed validated via validateMotorSpec.
 */

import { XMLParser } from 'fast-xml-parser';
import {
  MotorSpec,
  ThrustPoint,
  validateMotorSpec,
  integrateThrustCurve,
  normalizeMotorId,
  impulseClassFor,
} from '../propulsion/motorDatabase';

export class InvalidRaspEngError extends Error {
  constructor(message: string) {
    super(`Invalid RASP .eng motor file: ${message}`);
    this.name = 'InvalidRaspEngError';
  }
}

export class InvalidRseFileError extends Error {
  constructor(message: string) {
    super(`Invalid RockSim .rse motor file: ${message}`);
    this.name = 'InvalidRseFileError';
  }
}

/** SI units carried between the raw-file layer and the motor-record finalizer. */
interface MotorParts {
  designation: string;
  manufacturer: string;
  diameter: number;      // meters
  length: number;        // meters
  propellantMass: number; // kg
  totalMass: number;     // kg
  points: ThrustPoint[];
}

type ErrorCtor = new (message: string) => Error;

/** Strict numeric token test: rejects partial parses like "8.8-6.06-14.2". */
function isNumberToken(token: string): boolean {
  return /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(token);
}

/**
 * Shared curve sanity checks shared by both adapters: at least two points,
 * ignition at t=0, strictly increasing finite times, finite nonnegative
 * thrust, and zero-thrust endpoints (validateMotorSpec also requires these —
 * this layer produces the file-specific error class and message).
 */
function checkCurve(points: ThrustPoint[], Err: ErrorCtor): void {
  if (points.length < 2) {
    throw new Err('thrust curve needs at least two points');
  }
  if (points[0].time !== 0) {
    throw new Err('thrust curve must start at t=0');
  }
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    if (!Number.isFinite(p.time) || !Number.isFinite(p.thrust) || p.thrust < 0) {
      throw new Err(`thrust point ${i} must carry finite time and nonnegative thrust`);
    }
    if (i > 0 && !(p.time > points[i - 1].time)) {
      throw new Err(`thrust times must strictly increase (point ${i})`);
    }
  }
  if (points[0].thrust !== 0 || points[points.length - 1].thrust !== 0) {
    throw new Err('thrust curve endpoints must be zero');
  }
  if (points[points.length - 1].time <= 0) {
    throw new Err('thrust curve must extend past t=0');
  }
}

/**
 * Resolves duplicate timestamps (t[i] === t[i-1]) that occur in real certified
 * ThrustCurve .rse/.eng files (e.g. CTI K1620 with two samples at t = 0.08 s):
 * consecutive identical (time, value) rows are collapsed, and distinct-value
 * duplicate timestamps are nudged forward by at most 0.1 ms within the open
 * interval to the next sample. Strictly decreasing timestamps (t[i] < t[i-1])
 * are left untouched so downstream monotonic validation still rejects them.
 */
function resolveDuplicateTimestamps<T extends { time: number }>(
  points: T[],
  samePayload: (a: T, b: T) => boolean,
): T[] {
  if (points.length < 2) return points;
  const out: T[] = [];
  let i = 0;
  while (i < points.length) {
    const t = points[i].time;
    let j = i + 1;
    while (j < points.length && Number.isFinite(t) && points[j].time === t) {
      j++;
    }
    if (j === i + 1) {
      out.push(points[i]);
      i = j;
      continue;
    }
    // Collapse exact consecutive duplicates at the same timestamp.
    const unique: T[] = [points[i]];
    for (let k = i + 1; k < j; k++) {
      if (!samePayload(unique[unique.length - 1], points[k])) {
        unique.push(points[k]);
      }
    }
    if (unique.length === 1) {
      out.push(unique[0]);
      i = j;
      continue;
    }
    const nextTime = j < points.length ? points[j].time : undefined;
    // If the following sample goes backwards in time, leave untouched so
    // checkCurve fails closed on non-monotonic input.
    if (nextTime !== undefined && !(nextTime > t)) {
      for (const p of unique) out.push(p);
      i = j;
      continue;
    }
    const dt = nextTime !== undefined
      ? Math.min(1e-4, (nextTime - t) / (unique.length + 1))
      : 1e-4;
    for (let k = 0; k < unique.length; k++) {
      out.push(k === 0 ? unique[k] : { ...unique[k], time: t + k * dt });
    }
    i = j;
  }
  return out;
}

/**
 * Builds the final MotorSpec from file-extracted parts. All impulse metrics
 * come from the curve: the trapezoidal integral (the same law depletion uses)
 * for totalImpulse, integral/burnTime for avgThrust, curve peak for maxThrust,
 * and the final curve time for burnTime. The record is then fail-closed
 * validated; validation failures (e.g. degenerate zero-impulse curves) surface
 * as the adapter's own error class with the validator's detail.
 */
function buildMotorSpec(parts: MotorParts, Err: ErrorCtor): MotorSpec {
  // Foreign files tabulate from the first post-ignition sample: every
  // certified Estes .eng sampled on 2026-09-27 starts 2–256 ms after t=0
  // with thrust already positive and ends at zero. A motor produces zero
  // thrust at the ignition instant itself, so anchor the curve there instead
  // of rejecting the file — the gap is interpolated linearly by the
  // trapezoidal integrator (a ≈16 ms ramp contributes ≈0.009 N·s), and the
  // record still passes the same fail-closed validateMotorSpec afterwards.
  // Negative-time starts are NOT anchored: checkCurve still rejects them.
  let points =
    parts.points.length > 0 && parts.points[0].time > 0
      ? [{ time: 0, thrust: 0 }, ...parts.points]
      : parts.points.map((p) => ({ ...p }));
  // OpenMotor's RASP exporter emits a 0.01 N ignition floor at t=0 (e.g.
  // "0 0.01" on a multi-kN motor) so legacy RASP88 parsers do not see "0 0".
  // Clamp a negligible ignition floor (<= 0.05 N and <= 0.01% of peak thrust)
  // to zero while still rejecting genuine non-zero t=0 jumps.
  if (points.length >= 2 && points[0].time === 0 && points[0].thrust > 0) {
    const peak = Math.max(...points.map((p) => p.thrust));
    if (points[0].thrust <= 0.05 && peak > 0 && points[0].thrust <= 1e-4 * peak) {
      points[0] = { time: 0, thrust: 0 };
    }
  }
  // Certified ThrustCurve.org files (e.g. Cesaroni CTI) sometimes end with a
  // vertical drop to zero at the same timestamp as the last positive sample
  // ("3.00 85.00" then "3.00 0.00"). Nudge the terminal zero by 0.1 ms so
  // times stay strictly increasing without altering impulse (< 0.01%).
  if (points.length >= 2) {
    const last = points[points.length - 1];
    const prev = points[points.length - 2];
    if (last.time === prev.time && last.thrust === 0 && prev.thrust > 0) {
      points[points.length - 1] = { time: last.time + 1e-4, thrust: 0 };
    }
  }
  // Certified ThrustCurve .rse/.eng files (e.g. CTI K1620-Vmax) also carry
  // occasional duplicate interior timestamps; deduplicate/nudge cleanly while
  // still rejecting genuinely out-of-order (decreasing) timestamps below.
  points = resolveDuplicateTimestamps(points, (a, b) => a.thrust === b.thrust);
  checkCurve(points, Err);

  const motor: MotorSpec = {
    id: normalizeMotorId(parts.designation),
    designation: parts.designation,
    manufacturer: parts.manufacturer,
    impulseClass: '?',
    diameter: parts.diameter,
    length: parts.length,
    totalImpulse: 0,
    avgThrust: 0,
    maxThrust: 0,
    burnTime: points[points.length - 1].time,
    propellantMass: parts.propellantMass,
    totalMass: parts.totalMass,
    dryMass: parts.totalMass - parts.propellantMass,
    thrustCurve: points,
  };

  const totalImpulse = integrateThrustCurve(motor, motor.burnTime);
  motor.totalImpulse = totalImpulse;
  motor.avgThrust = totalImpulse / motor.burnTime;
  motor.maxThrust = Math.max(...points.map((p) => p.thrust));
  motor.impulseClass = impulseClassFor(totalImpulse);

  try {
    validateMotorSpec(motor);
  } catch (err) {
    throw new Err(`curve fails motor validation: ${(err as Error).message}`);
  }
  return motor;
}

/**
 * True when a non-comment RASP line matches a motor header: at least one
 * non-numeric designation token before the first number AND at least 4 numeric
 * tokens (`diameter length ... propMass totalMass`).
 */
function isRaspHeaderLine(line: string): boolean {
  const tokens = line.split(/\s+/);
  const numericTokens = tokens.filter(isNumberToken);
  if (numericTokens.length < 4) return false;
  const firstNumericIndex = tokens.indexOf(numericTokens[0]);
  return firstNumericIndex > 0;
}

/** Parse one single-motor block of stripped non-comment RASP lines. */
function parseRaspEngBlock(lines: string[]): MotorSpec {
  // Header: leading non-numeric tokens form the designation; numeric tokens
  // are [dia(mm), len(mm), ..., propMass(kg), totalMass(kg)] — intermediate
  // numbers (nameplate impulse/avg/peak) are deliberately ignored.
  const headerTokens = lines[0].split(/\s+/);
  const numericTokens = headerTokens.filter(isNumberToken);
  if (numericTokens.length < 4) {
    throw new InvalidRaspEngError(
      `header line needs at least 4 numbers (diameter mm, length mm, propellant mass kg, total mass kg); got ${numericTokens.length}`,
    );
  }
  const firstNumericIndex = headerTokens.indexOf(numericTokens[0]);
  const designation = headerTokens.slice(0, firstNumericIndex).join(' ').trim() || 'Unnamed Motor';

  const diameterMm = Number(numericTokens[0]);
  const lengthMm = Number(numericTokens[1]);
  const propellantMass = Number(numericTokens[numericTokens.length - 2]);
  const totalMass = Number(numericTokens[numericTokens.length - 1]);
  if (!(diameterMm > 0) || !(lengthMm > 0)) {
    throw new InvalidRaspEngError('diameter and length must be positive');
  }
  if (!(propellantMass > 0) || !(totalMass >= propellantMass)) {
    throw new InvalidRaspEngError('propellant mass must be positive and not exceed total mass');
  }

  const points: ThrustPoint[] = [];
  for (let i = 1; i < lines.length; i++) {
    const nums = lines[i].split(/\s+/).filter(isNumberToken).map(Number);
    if (nums.length === 0) {
      throw new InvalidRaspEngError(`thrust line ${i + 1} carries no numeric time/thrust pairs`);
    }
    if (nums.length % 2 !== 0) {
      throw new InvalidRaspEngError(`thrust line ${i + 1} has an odd number of values`);
    }
    for (let j = 0; j < nums.length; j += 2) {
      points.push({ time: nums[j], thrust: nums[j + 1] });
    }
  }

  return buildMotorSpec(
    {
      designation,
      manufacturer: 'RASP Import',
      diameter: diameterMm / 1000,
      length: lengthMm / 1000,
      propellantMass,
      totalMass,
      points,
    },
    InvalidRaspEngError,
  );
}

/**
 * Parses all motors in a single- or multi-motor RASP `.eng` file (standard
 * RASP88/ThrustCurve concatenated layout). Every motor block is fail-closed
 * validated via `validateMotorSpec`.
 */
export function parseRaspEngAll(text: string): MotorSpec[] {
  if (typeof text !== 'string') {
    throw new InvalidRaspEngError('input must be a string');
  }
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith(';') && !l.startsWith('#'));
  if (lines.length === 0) {
    throw new InvalidRaspEngError('no data lines (empty file or comments only)');
  }

  // Some community RASP .eng files include a bare column label line (e.g.
  // "Time Thrust") before the real RASP header without a ';' comment prefix.
  if (lines.length > 1) {
    const firstNums = lines[0].split(/\s+/).filter(isNumberToken);
    const secondNums = lines[1].split(/\s+/).filter(isNumberToken);
    if (firstNums.length === 0 && secondNums.length >= 4 && /^time\b/i.test(lines[0])) {
      lines.shift();
    }
  }

  // Partition concatenated RASP motor blocks at each subsequent header line
  // once the current block has already collected at least one data line.
  const blocks: string[][] = [];
  let current: string[] = [lines[0]];
  for (let i = 1; i < lines.length; i++) {
    if (current.length > 1 && isRaspHeaderLine(lines[i])) {
      blocks.push(current);
      current = [lines[i]];
    } else {
      current.push(lines[i]);
    }
  }
  blocks.push(current);

  return blocks.map((block) => parseRaspEngBlock(block));
}

/**
 * Parses a RASP .eng motor file (ThrustCurve/RASP88 layout). For multi-motor
 * RASP `.eng` files containing concatenated definitions, validates all blocks
 * fail-closed and returns the first motor (use `parseRaspEngAll` to read every
 * motor in a multi-motor file).
 */
export function parseRaspEng(text: string): MotorSpec {
  return parseRaspEngAll(text)[0];
}

/**
 * Exports a validated MotorSpec as RASP .eng text in the exact dialect
 * parseRaspEng accepts (bidirectional round-trip contract). Header order:
 * designation, diameter (mm), length (mm), then the three nameplate impulse
 * columns (which the parser deliberately ignores — the curve stays the only
 * authority), then propellant and total mass (kg). Numeric tokens are emitted
 * as shortest round-trip strings, so the tabulated curve — and every metric
 * derived from it — is recovered exactly on re-import. Bare-number designation
 * tokens are dropped: the RASP name column cannot carry them without shifting
 * the geometry/mass columns.
 *
 * Fail-closed: the record is validateMotorSpec-gated first — this emitter
 * never produces a file the parser (or its validator) would reject.
 */
export function exportToEng(motor: MotorSpec): string {
  validateMotorSpec(motor);

  const number = (v: number): string => String(v);
  const designationTokens = motor.designation.trim().split(/\s+/).filter((t) => !isNumberToken(t));
  const designation = designationTokens.join(' ') || 'Unnamed Motor';
  const header = [
    designation,
    number(motor.diameter * 1000),
    number(motor.length * 1000),
    number(motor.totalImpulse),
    number(motor.avgThrust),
    number(motor.maxThrust),
    number(motor.propellantMass),
    number(motor.totalMass),
  ].join(' ');
  const curveLines = motor.thrustCurve.map((p) => `${number(p.time)} ${number(p.thrust)}`);
  return [header, ...curveLines, ''].join('\n');
}

/**
 * Exports a validated MotorSpec as RockSim .rse XML in the exact dialect
 * parseRseXml accepts (bidirectional round-trip contract). Masses are
 * emitted in grams and geometry in millimeters; the curve carries the
 * only impulse authority on re-import, exactly as in the .eng adapter.
 *
 * The `code` element carries the designation minus the manufacturer
 * prefix (when the designation starts with it, e.g. "Estes C6" → code
 * "C6"). Records whose designation does not carry the full manufacturer
 * string (e.g. manufacturer "Cesaroni (CTI)" vs designation "Cesaroni
 * …") keep the whole designation as code, and re-import yields the
 * manufacturer-qualified "MFR designation" form — both fields stay
 * truthful, and the mapping is pinned by the round-trip suite.
 *
 * Fail-closed: the record is validateMotorSpec-gated first — this emitter
 * never produces a file the parser (or its validator) would reject.
 */
export function exportToRse(motor: MotorSpec): string {
  validateMotorSpec(motor);

  const number = (v: number): string => String(v);
  const manufacturer = motor.manufacturer.trim() || 'Unknown';
  const designation = motor.designation.trim() || 'Unnamed Motor';
  const code =
    manufacturer !== 'Unknown' && designation.toLowerCase().startsWith(manufacturer.toLowerCase() + ' ')
      ? designation.slice(manufacturer.length + 1).trim() || designation
      : designation;
  const lines = [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<rocket-engine-data>',
    `  <manufacturer>${escapeXml(manufacturer)}</manufacturer>`,
    `  <code>${escapeXml(code)}</code>`,
    `  <diameter>${number(motor.diameter * 1000)}</diameter>`,
    `  <length>${number(motor.length * 1000)}</length>`,
    `  <init-weight>${number(motor.totalMass * 1000)}</init-weight>`,
    `  <prop-weight>${number(motor.propellantMass * 1000)}</prop-weight>`,
    '  <data>',
    ...motor.thrustCurve.map(
      (p) => `    <data-point><time>${number(p.time)}</time><thrust>${number(p.thrust)}</thrust></data-point>`
    ),
    '  </data>',
    '</rocket-engine-data>',
    '',
  ];
  return lines.join('\n');
}

/** Minimal XML text escape for element content this writer emits. */
function escapeXml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** Reads a scalar field by any of several spellings (kebab/camel/lowercase). */
function readField(node: Record<string, unknown>, ...names: string[]): unknown {
  for (const name of names) {
    const want = name.toLowerCase().replace(/[-_]/g, '');
    const key = Object.keys(node).find((k) => k.toLowerCase().replace(/[-_]/g, '') === want);
    if (key !== undefined) {
      const v = node[key];
      if (v !== undefined && v !== null && v !== '') return v;
    }
  }
  return undefined;
}

function asNumber(v: unknown): number | undefined {
  if (typeof v === 'number') return Number.isFinite(v) ? v : undefined;
  if (typeof v === 'string') {
    const n = Number(v.trim());
    return Number.isFinite(n) ? n : undefined;
  }
  return undefined;
}

/** Recursively harvests {time, thrust} records from the <data> tree. */
function collectDataPoints(node: unknown, out: ThrustPoint[]): void {
  if (Array.isArray(node)) {
    for (const item of node) collectDataPoints(item, out);
    return;
  }
  if (!node || typeof node !== 'object') return;
  const rec = node as Record<string, unknown>;
  const time = asNumber(rec.time);
  const thrust = asNumber(rec.thrust);
  if (time !== undefined && thrust !== undefined) {
    out.push({ time, thrust });
    return;
  }
  for (const val of Object.values(rec)) collectDataPoints(val, out);
}

/**
 * Parses a RockSim .rse motor file (XML).
 *
 * Expected layout: <rocket-engine-data> with <manufacturer>, <code>,
 * <diameter> (mm), <length> (mm), <init-weight> (g), <prop-weight> (g) and a
 * <data> block of <data-point> entries carrying <time> (s) and <thrust> (N).
 * Tag spellings are normalized (kebab/camel both accepted); burn-time, avg-
 * thrust, and peak-thrust fields are display data only — impulse metrics are
 * derived from the curve, exactly as in the .eng adapter.
 */
/**
 * The RockSim engine-database layout ThrustCurve.org and RockSim actually
 * publish: `<engine-database><engine-list><engine code mfg dia len initWt
 * propWt Type …><data><eng-data t f m cg/>`. Everything is in attributes;
 * `m` is the propellant mass remaining (g) and `cg` the motor CG from its
 * forward end (mm). For a motor typed `hybrid` (or `liquid`) those samples
 * become the motor's mass table (coverage-10pct R11): mass and CG then follow
 * the file instead of the solid impulse-proportional law. Returns null when
 * the text is not this layout.
 */
function parseRseEngineDatabase(text: string): MotorSpec | null {
  let parsed: Record<string, unknown>;
  try {
    parsed = new XMLParser({
      ignoreAttributes: false,
      attributeNamePrefix: '',
      processEntities: { enabled: true, maxEntityCount: 64, maxTotalExpansions: 10_000 },
    }).parse(text);
  } catch {
    return null;
  }
  const list = ((parsed['engine-database'] as Record<string, unknown> | undefined)?.['engine-list']) as Record<string, unknown> | undefined;
  const raw = list?.engine;
  if (!raw) return null;
  const engines = Array.isArray(raw) ? raw : [raw];
  if (engines.length !== 1) throw new InvalidRseFileError(`file holds ${engines.length} engines; import one engine per file`);
  const e = engines[0] as Record<string, unknown>;
  const num = (k: string) => asNumber(e[k]);
  const dia = num('dia'); const len = num('len'); const initWt = num('initWt'); const propWt = num('propWt');
  if (!(dia! > 0) || !(len! > 0)) throw new InvalidRseFileError('engine dia and len must be present and positive (mm)');
  if (!(propWt! > 0) || !(initWt! >= propWt!)) throw new InvalidRseFileError('engine initWt and propWt must be present, positive, and ordered (g)');
  const mfg = String(e.mfg ?? 'Unknown').trim(); const code = String(e.code ?? '').trim();
  const designation = [mfg && mfg !== 'Unknown' ? mfg : null, code].filter((x): x is string => !!x).join(' ') || 'Unnamed Motor';
  const data = (e.data as Record<string, unknown> | undefined)?.['eng-data'];
  const rows = (Array.isArray(data) ? data : data ? [data] : []) as Record<string, unknown>[];
  const samples = rows.map((r) => ({ t: asNumber(r.t), f: asNumber(r.f), m: asNumber(r.m), cg: asNumber(r.cg) }));
  if (samples.length < 2 || samples.some((x) => x.t === undefined || x.f === undefined)) throw new InvalidRseFileError('engine data needs at least two <eng-data t f> samples');
  const points: ThrustPoint[] = samples.map((x) => ({ time: x.t!, thrust: x.f! }));
  const motor = buildMotorSpec({ designation, manufacturer: mfg, diameter: dia! / 1000, length: len! / 1000, propellantMass: propWt! / 1000, totalMass: initWt! / 1000, points }, InvalidRseFileError);
  const type = String(e.Type ?? e.type ?? '').toLowerCase();
  if ((type === 'hybrid' || type === 'liquid') && samples.every((x) => x.m !== undefined && x.cg !== undefined)) {
    const dry = motor.dryMass;
    const lengthM = len! / 1000;
    let table = samples.map((x) => ({ time: x.t!, massKg: dry + Math.max(0, x.m!) / 1000, cgFromAftM: Math.min(lengthM, Math.max(0, lengthM - x.cg! / 1000)) }));
    table = resolveDuplicateTimestamps(table, (a, b) => a.massKg === b.massKg && a.cgFromAftM === b.cgFromAftM);
    if (table[0].time > 0) table.unshift({ ...table[0], time: 0 });
    // Pin the ends to the record's own loaded and dry masses (the file's first/last m).
    table[0] = { ...table[0], massKg: motor.totalMass };
    const end = { time: Math.max(table.at(-1)!.time, motor.burnTime), massKg: dry, cgFromAftM: table.at(-1)!.cgFromAftM };
    if (table.at(-1)!.time >= end.time) table[table.length - 1] = end; else table.push(end);
    motor.massTable = table;
  }
  return motor;
}

export function parseRseXml(text: string): MotorSpec {
  if (typeof text !== 'string' || text.trim().length === 0) {
    throw new InvalidRseFileError('input must be a non-empty string');
  }
  const database = parseRseEngineDatabase(text);
  if (database) return database;

  let parsed: Record<string, unknown>;
  try {
    parsed = new XMLParser({
      ignoreAttributes: true,
      processEntities: { enabled: true, maxEntityCount: 64, maxTotalExpansions: 10_000 },
    }).parse(text);
  } catch (err) {
    throw new InvalidRseFileError(`XML parse failed: ${(err as Error).message}`);
  }

  const root = (parsed['rocket-engine-data'] ?? parsed) as Record<string, unknown> | undefined;
  if (!root || typeof root !== 'object') {
    throw new InvalidRseFileError('missing <rocket-engine-data> root element');
  }
  const node = root as Record<string, unknown>;

  const manufacturer = String(readField(node, 'manufacturer') ?? 'Unknown').trim();
  const code = String(readField(node, 'code') ?? '').trim();
  const designation =
    [manufacturer !== 'Unknown' && manufacturer !== '' ? manufacturer : null, code]
      .filter((s): s is string => !!s)
      .join(' ')
      .trim() || 'Unnamed Motor';

  const diameterMm = asNumber(readField(node, 'diameter'));
  const lengthMm = asNumber(readField(node, 'length'));
  const initWeightG = asNumber(readField(node, 'init-weight', 'initweight', 'total-mass', 'totalmass'));
  const propWeightG = asNumber(readField(node, 'prop-weight', 'propweight', 'propellant-weight'));
  if (diameterMm === undefined || lengthMm === undefined || !(diameterMm > 0) || !(lengthMm > 0)) {
    throw new InvalidRseFileError('diameter and length must be present and positive (mm)');
  }
  if (initWeightG === undefined || propWeightG === undefined || !(propWeightG > 0) || !(initWeightG >= propWeightG)) {
    throw new InvalidRseFileError('init-weight and prop-weight must be present, positive, and ordered (g)');
  }

  const points: ThrustPoint[] = [];
  collectDataPoints(readField(node, 'data'), points);

  return buildMotorSpec(
    {
      designation,
      manufacturer,
      diameter: diameterMm / 1000,
      length: lengthMm / 1000,
      propellantMass: propWeightG / 1000,
      totalMass: initWeightG / 1000,
      points,
    },
    InvalidRseFileError,
  );
}