/**
 * Astraea OpenRocket (.ork) File Adapter
 * Bi-directional import and export for OpenRocket XML / ZIP archives.
 */

import JSZip from 'jszip';
import { analyzeFreeformPlanform } from '../aero/finPlanform';
import { XMLParser } from 'fast-xml-parser';
import {
  RocketVehicle,
  RocketComponent,
  NoseconeComponent,
  BodyTubeComponent,
  TransitionComponent,
  TransitionShape,
  TrapezoidFinSetComponent,
  EllipticalFinSetComponent,
  FreeformFinSetComponent,
  FinPoint,
  ParachuteComponent,
  MassComponent,
  NoseconeShape,
  FinCrossSection,
  STANDARD_MATERIALS,
  INTERNAL_PART_KINDS,
  INTERNAL_PART_LABELS,
  type InternalComponent,
  type InternalPartKind,
  type MeasuredMassGroup,
} from '../core/types';
import { decodeXmlText, emptyImportLosses, type ImportLosses } from './importLosses';
import { aggregateVehicleMass, structuralMassAtDensity, type StructuralComponent } from '../core/mass';
import { recoveryChutes } from '../sim/parachuteRoles';

/**
 * Largest decompressed rocket XML accepted from an .ork archive. Real files
 * are well under 1 MiB; the 8 MiB compressed import budget alone does not
 * bound this, because DEFLATE can expand about 1000:1.
 */
export const MAX_ORK_XML_BYTES = 64 * 1024 * 1024;

/**
 * Decompresses one archive entry, aborting as soon as the output passes
 * `limit` bytes. The size declared in the zip header is not trusted.
 */
interface JSZipStream {
  on(event: 'data', cb: (chunk: Uint8Array) => void): JSZipStream;
  on(event: 'error', cb: (err: Error) => void): JSZipStream;
  on(event: 'end', cb: () => void): JSZipStream;
  pause(): JSZipStream;
  resume(): JSZipStream;
}

/**
 * Streaming bounded gzip decoder backed by the Web/Node standard
 * `DecompressionStream('gzip')`. Feeds compressed input in 16 KiB slices,
 * aborts immediately when decompressed output crosses `limit` bytes (preventing
 * single-member gzip-bomb allocations), and enforces strict gzip trailer
 * (CRC32 + ISIZE) integrity. Single-member gzip (as written by OpenRocket's
 * GZIPOutputStream) is guaranteed across all WHATWG-compliant runtimes;
 * multi-member streams follow host `DecompressionStream` behavior.
 */
export async function readBoundedGzipText(bytes: Uint8Array, limit: number): Promise<string> {
  if (typeof DecompressionStream !== 'function') {
    throw new InvalidOrkFileError('Gzip decompression is unavailable in this runtime');
  }
  const ds = new DecompressionStream('gzip');
  const writer = ds.writable.getWriter();
  const reader = ds.readable.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  let abortedForLimit = false;

  const CHUNK_BYTES = 16 * 1024;
  const writePromise = (async () => {
    try {
      for (let off = 0; off < bytes.length; off += CHUNK_BYTES) {
        if (abortedForLimit) return;
        await writer.write(bytes.slice(off, Math.min(off + CHUNK_BYTES, bytes.length)));
      }
      if (!abortedForLimit) {
        await writer.close();
      }
    } catch (err) {
      if (abortedForLimit) return;
      throw err;
    }
  })();
  // Attach a rejection handler immediately so early reader aborts never trigger
  // an unhandled rejection before we inspect `writePromise`.
  const settledWrite = writePromise.then(
    () => ({ ok: true as const }),
    (err: unknown) => ({ ok: false as const, err }),
  );

  try {
    while (true) {
      let step: ReadableStreamReadResult<Uint8Array>;
      try {
        step = await reader.read();
      } catch (err) {
        throw new InvalidOrkFileError(
          `Corrupted or truncated gzip .ork archive: ${(err as Error).message || 'stream decode failed'}`,
        );
      }
      if (step.done) break;
      const chunk = step.value;
      if (!chunk || chunk.byteLength === 0) continue;
      total += chunk.byteLength;
      if (total > limit) {
        abortedForLimit = true;
        await Promise.allSettled([reader.cancel(), writer.abort()]);
        await settledWrite;
        throw new InvalidOrkFileError(
          `Rocket XML inside the gzip archive expands past ${limit / (1024 * 1024)} MB and was not read`,
        );
      }
      chunks.push(chunk);
    }
    const writeOutcome = await settledWrite;
    if (!writeOutcome.ok) {
      throw new InvalidOrkFileError(
        `Corrupted or truncated gzip .ork archive: ${(writeOutcome.err as Error)?.message || 'stream write failed'}`,
      );
    }
  } finally {
    reader.releaseLock();
  }

  const merged = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    merged.set(c, offset);
    offset += c.byteLength;
  }
  return new TextDecoder('utf-8').decode(merged);
}

async function readBoundedText(entry: JSZip.JSZipObject, limit: number): Promise<string> {
  const chunks: Uint8Array[] = [];
  let total = 0;
  await new Promise<void>((resolve, reject) => {
    // `internalStream` is public JSZip API (documented) but missing from its typings.
    const stream = (entry as unknown as { internalStream(type: 'uint8array'): JSZipStream }).internalStream('uint8array');
    stream
      .on('data', (chunk: Uint8Array) => {
        total += chunk.length;
        if (total > limit) {
          stream.pause();
          reject(new InvalidOrkFileError(
            `Rocket XML inside the archive expands past ${limit / (1024 * 1024)} MB and was not read`,
          ));
          return;
        }
        chunks.push(chunk);
      })
      .on('error', (err: Error) => reject(new InvalidOrkFileError(`Archive extraction failed: ${err.message}`)))
      .on('end', () => resolve())
      .resume();
  });
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  return new TextDecoder('utf-8').decode(bytes);
}

export class InvalidOrkFileError extends Error {
  constructor(message: string) {
    super(`Invalid OpenRocket (.ork) file: ${message}`);
    this.name = 'InvalidOrkFileError';
  }
}

/**
 * Maps OpenRocket nosecone shape string + optional `<shapeparameter>` to Astraea shape.
 * - `haack` with C > 1e-6 (e.g. C = 1/3) -> `'lvhaack'`; C = 0 or absent -> `'vonkarman'`
 * - `power` / `powerlaw` -> `'powerlaw'` (preserves `shapeParameter` in `[0, 1]`, default `0.5`)
 * - `secantogive` -> `'secantogive'` (preserves `ogiveRadiusRatio >= 1.0`, default `1.5`)
 */
function mapNoseconeShape(
  orkShape: string | undefined,
  rawParam: unknown,
): { shape: NoseconeShape; shapeParameter?: number; ogiveRadiusRatio?: number } {
  const shape = (orkShape || '').trim().toUpperCase();
  const parsedParam =
    rawParam !== undefined && rawParam !== '' && rawParam !== null
      ? parseFloat(String(rawParam))
      : undefined;
  const finiteParam = parsedParam !== undefined && Number.isFinite(parsedParam) ? parsedParam : undefined;

  if (shape.includes('CONICAL')) return { shape: 'conical' };
  if (shape.includes('LVHAACK') || shape.includes('LV_HAACK') || shape.includes('LV-HAACK')) {
    return { shape: 'lvhaack' };
  }
  if (shape.includes('HAACK')) {
    if (finiteParam !== undefined && finiteParam > 1e-6) {
      return { shape: 'lvhaack' };
    }
    return { shape: 'vonkarman' };
  }
  if (shape.includes('VONKARMAN') || shape.includes('VON_KARMAN')) return { shape: 'vonkarman' };
  if (shape.includes('POWER')) {
    const n = finiteParam !== undefined ? Math.min(1, Math.max(0, finiteParam)) : 0.5;
    return { shape: 'powerlaw', shapeParameter: n };
  }
  if (shape.includes('PARABOLIC')) return { shape: 'parabolic' };
  if (shape.includes('ELLIPSOID') || shape.includes('ELLIPTICAL')) return { shape: 'elliptical' };
  if (shape.includes('SECANT')) {
    const k = finiteParam !== undefined && finiteParam >= 1 ? finiteParam : 1.5;
    return { shape: 'secantogive', ogiveRadiusRatio: k };
  }
  return { shape: 'ogive' };
}

/**
 * Maps OpenRocket surface finish string to the nearest Astraea calibrated
 * surface finish (monotonically ordered by equivalent sand roughness:
 * mirror 0 µm -> Smooth (Zero Roughness), polished 2 µm -> Polished 1.3 µm,
 * smooth 20 µm -> Camouflage Paint 10.2 µm, normal 60 µm -> Rough Camouflage
 * Paint 30.5 µm, unfinished 150 µm -> Galvanized Metal 152 µm, rough 500 µm ->
 * Cast Iron (Very Rough) 254 µm).
 *
 * Normalizes whitespace/punctuation and strips an optional leading `finish`
 * prefix written by OpenRocket 23.09+ (e.g. `finishpolished`, `finishnormal`).
 */
function mapOrkFinish(orkFinish: string | undefined): string | undefined {
  const raw = (orkFinish || '').trim().toLowerCase().replace(/[\s_-]+/g, '');
  const f = raw.startsWith('finish') && raw.length > 6 ? raw.slice(6) : raw;
  if (f === 'mirror') return 'Smooth (Zero Roughness)';
  if (f === 'polished') return 'Polished';
  if (f === 'smooth' || f === 'smoothpaint') return 'Camouflage Paint';
  if (f === 'normal' || f === 'regularpaint') return 'Rough Camouflage Paint';
  if (f === 'unfinished') return 'Galvanized Metal';
  if (f === 'rough') return 'Cast Iron (Very Rough)';
  return undefined;
}

/** Nominal OpenRocket surface roughness (µm) for each mapped Astraea finish. */
const FINISH_ROUGHNESS_UM: Record<string, number> = {
  'Smooth (Zero Roughness)': 0,
  'Polished': 2,
  'Camouflage Paint': 20,
  'Rough Camouflage Paint': 60,
  'Galvanized Metal': 150,
  'Cast Iron (Very Rough)': 500,
};

function finishForRoughnessUm(um: number): string {
  if (um <= 0.5) return 'Smooth (Zero Roughness)';
  if (um <= 6) return 'Polished';
  if (um <= 35) return 'Camouflage Paint';
  if (um <= 105) return 'Rough Camouflage Paint';
  if (um <= 300) return 'Galvanized Metal';
  return 'Cast Iron (Very Rough)';
}

/**
 * Maps OpenRocket fin cross section
 */
function mapFinCrossSection(crossSection: string | undefined): FinCrossSection {
  const cs = (crossSection || '').toUpperCase();
  if (cs.includes('ROUND')) return 'rounded';
  if (cs.includes('AIRFOIL')) return 'airfoil';
  if (cs.includes('WEDGE')) return 'double_wedge';
  return 'square';
}

/**
 * Safely parses numeric value from XML node
 */
function parseNum(val: unknown, fallback: number = 0): number {
  if (typeof val === 'number') return val;
  if (typeof val === 'string') {
    const parsed = parseFloat(val);
    return Number.isFinite(parsed) ? parsed : fallback;
  }
  return fallback;
}
/**
 * Where the part being read sits. `length`/diameters describe the immediate
 * parent (a body tube, or an inner tube holding nested parts); `frontAbs` is
 * that parent's front station from the nose tip; `base` is the parent's front
 * measured from the front of the body tube that hosts it (0 for a body tube),
 * because Astraea places parts from the last body tube's front.
 */
interface OrkParent {
  length: number;
  outerDiameter: number;
  innerDiameter: number;
  frontAbs: number;
  base: number;
  /** Host body tube component, for attaching launch lugs and rail buttons. */
  hostTube?: BodyTubeComponent;
  /** Largest inner-tube outer diameter seen in this host so far (centering ring `auto` bore). */
  innerTubeOd?: number;
  /** Rings with an automatic bore, resolved after the host's children are read. */
  pendingRings?: Array<{ c: InternalComponent; density?: number }>;
}

/**
 * Axial seat of a part as an offset from its host body tube's front.
 * OpenRocket writes `<axialoffset method="top|middle|bottom|absolute">` (older
 * files `<position type="…">`): the offset is measured from the parent's top
 * edge, its middle, or its bottom edge to the part's own top / middle /
 * bottom, or (`absolute`) from the nose tip to the part's top. A bare element
 * (older Astraea exports) means "top". `fallback` applies when the file
 * carries no position at all.
 */
function seatOffset(
  sub: Record<string, unknown>,
  parent: OrkParent | undefined,
  ownLength: number,
  name: string,
  what: string,
  fallback: number,
  losses?: ImportLosses,
): number {
  const raw = sub.axialoffset ?? sub.position;
  // The fallback is relative to the immediate parent, like a written offset.
  if (raw === undefined) return Math.max(0, (parent?.base ?? 0) + fallback);
  const rec = raw !== null && typeof raw === 'object' ? (raw as Record<string, unknown>) : undefined;
  const value = parseNum(rec ? rec['#text'] : raw, 0);
  const method = String(rec?.['@_method'] ?? rec?.['@_type'] ?? 'top').toLowerCase();
  const base = parent?.base ?? 0;
  let at: number;
  if (method === 'top') at = base + value;
  else if (method === 'middle' || method === 'bottom' || method === 'absolute') {
    if (!parent) {
      throw new InvalidOrkFileError(`${what} '${name}' is positioned from the ${method === 'absolute' ? 'nose tip' : `${method} of its parent`}, but has no body-tube parent; import refused rather than guessing its seat.`);
    }
    if (method === 'absolute') at = base + (value - parent.frontAbs);
    else at = base + (method === 'middle' ? (parent.length - ownLength) / 2 : parent.length - ownLength) + value;
  } else {
    throw new InvalidOrkFileError(`${what} '${name}' uses axial position method '${method}', which is not supported; import refused rather than guessing its seat.`);
  }
  if (at < -1e-6 && losses) losses.defaulted.push(`${what} “${name}” sits ${(-at * 1000).toFixed(1)} mm ahead of its host tube's front; placed at the tube front.`);
  return Math.max(0, at);
}

/** Fin seat: absent position means the aft seat of the parent tube. */
function finSeatOffset(
  sub: Record<string, unknown>,
  parent: OrkParent | undefined,
  rootChord: number,
  name: string,
): number {
  return seatOffset(sub, parent, rootChord, name, 'Fin set', parent ? Math.max(0, parent.length - rootChord) : 0);
}

/** A radius element that may read `auto`; returns undefined for `auto` or absent. */
function radiusOf(v: unknown): number | undefined {
  if (v === undefined) return undefined;
  const text = typeof v === 'object' && v !== null ? (v as Record<string, unknown>)['#text'] : v;
  if (typeof text === 'string' && text.trim().toLowerCase().startsWith('auto')) return undefined;
  const n = parseNum(text, Number.NaN);
  return Number.isFinite(n) ? n : undefined;
}

/** A radius field as written: a number, 'auto', or absent. */
function rawRadius(v: unknown): number | 'auto' | undefined {
  if (v === undefined) return undefined;
  const text = typeof v === 'object' && v !== null ? (v as Record<string, unknown>)['#text'] : v;
  if (typeof text === 'string' && text.trim().toLowerCase().startsWith('auto')) return 'auto';
  const n = parseNum(text, Number.NaN);
  return Number.isFinite(n) ? n : undefined;
}

/**
 * Resolve OpenRocket `auto` radii over the axial chain (nose cones, body tubes,
 * transitions) in visit order: an automatic radius takes the adjacent
 * component's (previous aft radius first, else the next fore radius). The
 * entries come from the same parsed tree walk the importer uses, so the two
 * can never fall out of step.
 */
function resolveChainRadii(raw: Array<{ fore: number | 'auto' | undefined; aft: number | 'auto' | undefined; tube: boolean }>): Array<{ fore: number; aft: number }> {
  const out = raw.map((r) => ({ fore: r.fore === 'auto' ? undefined : r.fore, aft: r.aft === 'auto' ? undefined : r.aft, tube: r.tube }));
  for (let pass = 0; pass < 3; pass++) {
    for (let i = 1; i < out.length; i++) {
      if (out[i].fore === undefined && out[i - 1].aft !== undefined) { out[i].fore = out[i - 1].aft; if (out[i].tube) out[i].aft = out[i].fore; }
    }
    for (let i = out.length - 2; i >= 0; i--) {
      if (out[i].aft === undefined && out[i + 1].fore !== undefined) { out[i].aft = out[i + 1].fore; if (out[i].tube) out[i].fore = out[i].aft; }
    }
  }
  return out.map((r) => ({ fore: r.fore ?? 0.025, aft: r.aft ?? 0.025 }));
}

/** The file's own material density (`<material density="…">`), when present. */
function fileDensity(sub: Record<string, unknown>): number | undefined {
  const raw = sub.material as Record<string, unknown> | string | undefined;
  if (!raw || typeof raw !== 'object') return undefined;
  const d = parseNum(raw['@_density'], Number.NaN);
  return Number.isFinite(d) && d > 0 ? d : undefined;
}

/** The file's density when it differs from the catalog material's by more than 5 %. */
function uncataloguedDensity(sub: Record<string, unknown>, materialId: string): number | undefined {
  const density = fileDensity(sub);
  const known = STANDARD_MATERIALS[materialId]?.density;
  return density !== undefined && known !== undefined && Math.abs(known - density) / density > 0.05 ? density : undefined;
}

/** Import-report line for a part whose file material became a different catalog material, if it did. */
function materialSubstitution(sub: Record<string, unknown>, partName: string, materialId: string): string | undefined {
  const raw = sub.material as Record<string, unknown> | string | undefined;
  const text = typeof raw === 'string' ? raw : raw?.['#text'];
  const label = typeof text === 'string' ? text.trim() : '';
  const density = fileDensity(sub);
  if (!label && density === undefined) return undefined; // the file names no material
  const used = STANDARD_MATERIALS[materialId];
  const same = [materialId, used.name].some((n) => n.toLowerCase() === label.toLowerCase());
  if (same && (density === undefined || Math.abs(used.density - density) / density <= 0.05)) return undefined;
  if (!label && density !== undefined && Math.abs(used.density - density) / density < 1e-3) return undefined;
  return `“${partName}”: file material ${label ? `“${label}”` : '(unnamed)'}${density !== undefined ? ` (${density} kg/m³)` : ''} imported as ${used.name} (${used.density} kg/m³).`;
}

/** Reads `<finpoints><point x= y=/>…</finpoints>` (document order) into fin points. */
function parseFinPoints(raw: unknown, name: string): FinPoint[] {
  const entries = Array.isArray(raw) ? (raw as unknown[]) : [];
  const points: FinPoint[] = [];
  for (const entry of entries) {
    if (!entry || typeof entry !== 'object') continue;
    const rec = entry as Record<string, unknown>;
    if (!('point' in rec)) continue;
    const attrs = (rec[ATTR_GROUP_KEY] ?? {}) as Record<string, unknown>;
    const x = parseNum(attrs['@_x'], Number.NaN);
    const y = parseNum(attrs['@_y'], Number.NaN);
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      throw new InvalidOrkFileError(`Freeform fin set '${name}' has a point without numeric x and y; import refused rather than dropping it.`);
    }
    points.push({ x, y });
  }
  if (points.length === 0) {
    throw new InvalidOrkFileError(`Freeform fin set '${name}' has no <finpoints>; import refused rather than inventing a planform.`);
  }
  return points;
}

/**
 * Material identity round-trip (F2: export→import mass fidelity).
 *
 * OpenRocket writes structural materials as `<material type="bulk"
 * density="…">Name</material>` on nosecones, tubes, transitions and fin
 * sets. Astraea's exporter writes the same shape with two guarantees of its
 * own: `density` is SI kg/m³ (the unit of STANDARD_MATERIALS) and the
 * element text is the Astraea material id when the component's material is
 * catalogued. Import resolution (see resolveMaterialId) prefers an exact
 * catalog id, then a catalog display-name match, then the nearest catalog
 * density within 5%, and keeps the legacy hardcoded default when the
 * element is absent (third-party and legacy files).
 */
function resolveMaterialId(sub: Record<string, unknown>, fallback: string): string {
  const raw = sub.material as unknown;
  const node = (
    typeof raw === 'string' ? { '#text': raw } : (raw as Record<string, unknown> | null)
  ) as { '#text'?: unknown; '@_density'?: unknown; density?: unknown } | null;
  if (!node) return fallback;
  const text = typeof node['#text'] === 'string' ? (node['#text'] as string).trim() : '';
  if (text) {
    const byId = Object.keys(STANDARD_MATERIALS).find((id) => id.toLowerCase() === text.toLowerCase());
    if (byId) return byId;
    const byName = Object.keys(STANDARD_MATERIALS).find(
      (id) => STANDARD_MATERIALS[id].name.toLowerCase() === text.toLowerCase()
    );
    if (byName) return byName;
  }
  const density = parseNum(node['@_density'] ?? node.density, Number.NaN);
  if (Number.isFinite(density) && (density as number) > 0) {
    let best: string | null = null;
    let bestRel = 0.05;
    for (const [id, mat] of Object.entries(STANDARD_MATERIALS)) {
      const rel = Math.abs(mat.density - (density as number)) / (density as number);
      if (rel < bestRel) {
        bestRel = rel;
        best = id;
      }
    }
    if (best) return best;
  }
  return fallback;
}

/**
 * Attribute group key used by fast-xml-parser in preserveOrder mode
 * (attributesGroupName): a single ': @'-style entry per element holding the
 * '@_'-prefixed attribute map.
 */
const ATTR_GROUP_KEY = ':@';

/**
 * Extracts the scalar value and attributes from a preserveOrder child entry
 * ({tag: [ {': @': attrs}, {'#text': value} ]}). Returns null when the entry
 * contains nested elements (a structural node, not a scalar).
 */
function orderedScalarValue(value: unknown): { attrs: Record<string, unknown>; text: unknown } | null {
  const arr = Array.isArray(value) ? value : [value];
  const attrs: Record<string, unknown> = {};
  const texts: unknown[] = [];
  for (const item of arr) {
    if (item && typeof item === 'object' && !Array.isArray(item)) {
      const keys = Object.keys(item as Record<string, unknown>);
      if (keys.length === 1 && keys[0] === ATTR_GROUP_KEY) {
        Object.assign(attrs, ((item as Record<string, unknown>)[ATTR_GROUP_KEY] ?? {}) as Record<string, unknown>);
        continue;
      }
      if (keys.length === 1 && keys[0] === '#text') {
        const t = (item as Record<string, unknown>)['#text'];
        if (t !== undefined) texts.push(t);
        continue;
      }
      return null; // nested element list → structural node
    }
    if (typeof item === 'string' || typeof item === 'number' || typeof item === 'boolean') {
      texts.push(item);
    }
  }
  return { attrs, text: texts.length === 0 ? undefined : texts.length === 1 ? texts[0] : texts };
}

/**
 * Converts one preserveOrder element ({tag: [child entries]}) into the plain
 * shape the per-component readers expect: scalar children become primitives,
 * repeated tags become arrays, tagged attributes are merged as '@_'-prefixed
 * keys, and nested subcomponents stay as the raw ordered child list so the
 * traversal keeps exact document order.
 */
/**
 * Convert OpenRocket group overrides (innermost first, whole-rocket last) into
 * first-class MeasuredMassGroup entries and validate them against the parsed
 * components so invalid measurements fail closed at import time.
 */
function buildMeasuredMassGroups(
  components: RocketComponent[],
  rawGroups: readonly { name: string; ids: string[]; massKg?: number; cgM?: number; wholeVehicle?: boolean }[],
  losses: ImportLosses,
): MeasuredMassGroup[] | undefined {
  const groups: MeasuredMassGroup[] = [];
  for (const g of rawGroups) {
    if (g.massKg === undefined && g.cgM === undefined) continue;
    if (!g.wholeVehicle && g.ids.length === 0) continue;
    const entry: MeasuredMassGroup = {
      name: g.name,
      ...(g.wholeVehicle ? {} : { componentIds: g.ids }),
      ...(g.massKg !== undefined ? { massKg: g.massKg } : {}),
      ...(g.cgM !== undefined ? { cgFromFrontM: g.cgM } : {}),
      source: 'openrocket',
    };
    groups.push(entry);
    (losses.overrides ??= []).push({ name: g.name, targetMassKg: g.massKg, targetCgM: g.cgM });
  }
  if (groups.length === 0) return undefined;
  try {
    aggregateVehicleMass({ id: 'ork-validate', name: 'validate', version: '1.0', author: '', components, measuredMass: groups });
  } catch (err) {
    throw new InvalidOrkFileError((err as Error).message);
  }
  return groups;
}

function orderedNodeToLegacy(entry: Record<string, unknown>): { tag: string; plain: Record<string, unknown> } {
  const tag = Object.keys(entry).find((k) => k !== ATTR_GROUP_KEY) ?? '';
  const plain: Record<string, unknown> = Object.create(null);
  // Keys already collected into a repeat array. A structural value is itself
  // an array (its raw child list), so "is it an array?" cannot tell a repeat
  // array from a first value: pushing into it would splice the second
  // element's children into the first one.
  const repeated = new Set<string>();
  const kids = entry[tag];
  if (kids !== undefined) {
    const arr = Array.isArray(kids) ? kids : [kids];
    for (const kid of arr) {
      if (!kid || typeof kid !== 'object' || Array.isArray(kid)) continue;
      // fast-xml-parser (preserveOrder) puts an element's attributes in a
      // ':@' key beside its tag key in the same object; take the tag key and
      // carry those attributes into the scalar, or `method="bottom"` on a fin
      // seat (and every other child attribute) is silently lost.
      const kidRec = kid as Record<string, unknown>;
      const tagKey = Object.keys(kidRec).find((key) => key !== ATTR_GROUP_KEY);
      const [k, v]: [string, unknown] = tagKey !== undefined
        ? [tagKey, kidRec[ATTR_GROUP_KEY] !== undefined
          ? [...(Array.isArray(kidRec[tagKey]) ? kidRec[tagKey] as unknown[] : [kidRec[tagKey]]), { [ATTR_GROUP_KEY]: kidRec[ATTR_GROUP_KEY] }]
          : kidRec[tagKey]]
        : [ATTR_GROUP_KEY, kidRec[ATTR_GROUP_KEY]];
      if (k === ATTR_GROUP_KEY) {
        if (v && typeof v === 'object') {
          for (const [ak, av] of Object.entries(v as Record<string, unknown>)) {
            if (ak !== '__proto__' && ak !== 'constructor' && ak !== 'prototype') plain[ak] = av;
          }
        }
        continue;
      }
      if (k === '#text') {
        plain['#text'] = v;
        continue;
      }
      const scalar = orderedScalarValue(v);
      let value: unknown;
      if (scalar === null) {
        value = v; // nested element list — kept raw (document order preserved)
      } else if (scalar.text === undefined) {
        value = Object.keys(scalar.attrs).length > 0 ? scalar.attrs : undefined;
      } else if (Object.keys(scalar.attrs).length > 0) {
        value = { ...scalar.attrs, '#text': scalar.text };
      } else {
        value = scalar.text;
      }
      // An empty <motormount/> still marks the mount; other empty elements carry nothing.
      if (value === undefined) { if (k === 'motormount') plain[k] = ''; continue; }
      if (Object.prototype.hasOwnProperty.call(plain, k)) {
        if (repeated.has(k)) (plain[k] as unknown[]).push(value);
        else {
          plain[k] = [plain[k], value];
          repeated.add(k);
        }
      } else {
        plain[k] = value;
      }
    }
  }
  return { tag, plain };
}

/**
 * Merges an ordered child list (array of {tag: [...]} entries) into a plain
 * object keyed by element name, preserving attributes and repeated tags.
 * Used to lift a named container (e.g. the rocket node) out of its parent's
 * child list, where each entry is one direct child element.
 */
function orderedListToPlain(entries: unknown[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const raw of entries) {
    if (!raw || typeof raw !== 'object') continue;
    const { tag, plain } = orderedNodeToLegacy(raw as Record<string, unknown>);
    if (!tag) continue;
    // Text-only entries ({name: [{'#text': 'X'}]}) collapse to the scalar;
    // entries with attributes or structure stay objects.
    const keys = Object.keys(plain);
    const value = keys.length === 1 && keys[0] === '#text' ? plain['#text'] : plain;
    if (Object.prototype.hasOwnProperty.call(out, tag)) {
      out[tag] = Array.isArray(out[tag]) ? [...(out[tag] as unknown[]), value] : [out[tag], value];
    } else {
      out[tag] = value;
    }
  }
  return out;
}

/**
 * Parses an OpenRocket (.ork) buffer or ArrayBuffer into a normalized RocketVehicle
 */
export async function parseOrkFile(data: ArrayBuffer | Uint8Array): Promise<RocketVehicle> {
  return (await parseOrkFileWithReport(data)).vehicle;
}

/** Element names that only group parts; their children are read, the group itself is not a part. */
const ORK_CONTAINERS = new Set(['stage', 'parallelstage', 'podset']);
/** Element names the reader turns into Astraea components. */
const ORK_READ = new Set(['nosecone', 'bodytube', 'transition', 'trapezoidfinset', 'ellipticalfinset', 'freeformfinset', 'parachute', 'masscomponent',
  'innertube', 'tubecoupler', 'centeringring', 'bulkhead', 'engineblock', 'shockcord', 'streamer', 'launchlug', 'railbutton']);

/**
 * Motors assigned in the file (`<motor>` blocks under each motor mount) and
 * the stored simulations, read from the XML text by name only: neither is
 * imported, so the import report names them instead of counting them.
 */
function orkMotorsAndSimulations(xmlText: string): { motors: string[]; simulations: string[] } {
  const motors: string[] = [];
  for (const block of xmlText.match(/<motor\b[^>]*>[\s\S]*?<\/motor>/g) ?? []) {
    const designation = /<designation>([^<]*)<\/designation>/.exec(block)?.[1];
    if (designation === undefined || decodeXmlText(designation) === '') continue;
    const manufacturer = /<manufacturer>([^<]*)<\/manufacturer>/.exec(block)?.[1];
    motors.push([manufacturer ? decodeXmlText(manufacturer) : '', decodeXmlText(designation)].filter(Boolean).join(' '));
  }
  const simulations: string[] = [];
  for (const block of xmlText.match(/<simulation\b[^>]*>[\s\S]*?<\/simulation>/g) ?? []) {
    const name = /<name>([^<]*)<\/name>/.exec(block)?.[1];
    simulations.push(name === undefined || decodeXmlText(name) === '' ? 'unnamed simulation' : decodeXmlText(name));
  }
  return { motors, simulations };
}

/** Parses an .ork file and names what the import left behind (see importLosses.ts). */
/** One OpenRocket stage as written in the file (coverage-10pct R8), top stage first. */
export interface OrkStage {
  name: string;
  /** Component ids of this stage, in document order. */
  componentIds: string[];
  /** Motor named in this stage's mount for the default (first) configuration. */
  motor?: { manufacturer: string; designation: string };
  /** `automatic`, `burnout`, `launch`, … from the stage's mount. */
  ignitionEvent?: string;
  ignitionDelayS?: number;
  /** Separation of this stage from the stage above (`burnout`, `ejection`, …). */
  separationEvent?: string;
  separationDelayS?: number;
}

/** Per-stage facts read directly from the document text (stages are never nested). */
function orkStageFacts(xml: string): Omit<OrkStage, 'componentIds'>[] {
  const out: Omit<OrkStage, 'componentIds'>[] = [];
  const re = /<stage>([\s\S]*?)<\/stage>/g;
  let m: RegExpExecArray | null;
  const tag = (block: string, t: string) => block.match(new RegExp(`<${t}>([^<]*)</${t}>`))?.[1]?.trim();
  while ((m = re.exec(xml)) !== null) {
    const b = m[1];
    const head = b.split('<subcomponents>')[0];
    const motorBlock = b.match(/<motor\b[^>]*>([\s\S]*?)<\/motor>/)?.[1];
    const ignBlock = b.match(/<ignitionconfiguration\b[^>]*>([\s\S]*?)<\/ignitionconfiguration>/)?.[1];
    const mount = b.match(/<motormount>([\s\S]*?)<\/motormount>/)?.[1];
    const sepBlock = head.match(/<separationconfiguration\b[^>]*>([\s\S]*?)<\/separationconfiguration>/)?.[1];
    const num = (v: string | undefined) => {
      if (v === undefined || v.trim() === '') return undefined;
      const n = Number(v);
      return Number.isFinite(n) ? n : undefined;
    };
    out.push({
      name: tag(head, 'name') ?? `Stage ${out.length + 1}`,
      ...(motorBlock ? { motor: { manufacturer: tag(motorBlock, 'manufacturer') ?? '', designation: tag(motorBlock, 'designation') ?? '' } } : {}),
      ...(ignBlock ?? mount ? { ignitionEvent: tag(ignBlock ?? mount!, 'ignitionevent'), ignitionDelayS: num(tag(ignBlock ?? mount!, 'ignitiondelay')) } : {}),
      ...((sepBlock ?? head).includes('<separationevent>') ? { separationEvent: tag(sepBlock ?? head, 'separationevent'), separationDelayS: num(tag(sepBlock ?? head, 'separationdelay')) } : {}),
    });
  }
  return out;
}

export async function parseOrkFileWithReport(data: ArrayBuffer | Uint8Array): Promise<{ vehicle: RocketVehicle; losses: ImportLosses; stages: OrkStage[] }> {
  const losses = emptyImportLosses();
  let currentStage = -1;
  const stageOf: Record<string, number> = {};
  let xmlText: string;
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  const isZip = bytes.length >= 2 && bytes[0] === 0x50 && bytes[1] === 0x4b;
  const isGzip = bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
  if (isGzip) {
    const decoded = (await readBoundedGzipText(bytes, MAX_ORK_XML_BYTES)).replace(/^\uFEFF/, '');
    if (/^(<\?xml\b|<openrocket\b|<rocket\b)/i.test(decoded.trimStart())) {
      xmlText = decoded;
    } else {
      throw new InvalidOrkFileError('Gzip archive does not contain OpenRocket XML');
    }
  } else if (!isZip) {
    if (bytes.byteLength > MAX_ORK_XML_BYTES) {
      throw new InvalidOrkFileError(`XML exceeds ${MAX_ORK_XML_BYTES} bytes`);
    }
    const decoded = new TextDecoder('utf-8').decode(bytes).replace(/^\uFEFF/, '');
    const trimmed = decoded.trimStart();
    if (/^(<\?xml\b|<openrocket\b|<rocket\b)/i.test(trimmed)) {
      xmlText = decoded;
    } else if (/^version https:\/\/git-lfs\.github\.com\/spec\/v1/i.test(trimmed)) {
      throw new InvalidOrkFileError('File is a Git LFS pointer, not an OpenRocket (.ork) archive');
    } else {
      throw new InvalidOrkFileError('Not a valid .ork archive (expected zipped OpenRocket file)');
    }
  } else {
    let zip: JSZip;
    try {
      zip = await JSZip.loadAsync(data);
    } catch (err) {
      const raw = (err as Error).message;
      const friendly = /end of central directory|jszip|corrupted zip/i.test(raw)
        ? 'Not a valid .ork archive (expected zipped OpenRocket file)'
        : `Archive extraction failed: ${raw}`;
      throw new InvalidOrkFileError(friendly);
    }

    // Find rocket.ork XML entry
    const xmlEntry = zip.file('rocket.ork') || Object.values(zip.files).find((f) => f.name.endsWith('.ork') || f.name.endsWith('.xml'));
    if (!xmlEntry) {
      throw new InvalidOrkFileError('No rocket.ork XML file found inside archive');
    }

    xmlText = await readBoundedText(xmlEntry, MAX_ORK_XML_BYTES);
  }
  const named = orkMotorsAndSimulations(xmlText);
  losses.fileMotors.push(...named.motors);
  losses.simulations.push(...named.simulations);
  const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: '@_',
    textNodeName: '#text',
    // Ordered-JS output: elements keep exact document order instead of being
    // regrouped by tag name (non-adjacent repeats like bodytube/transition/
    // bodytube otherwise collapse into one bodytube list at its first
    // occurrence, silently reordering the axial chain).
    preserveOrder: true,
    // OpenRocket escapes apostrophes as numeric XML references (e.g. &#39;).
    htmlEntities: true,
    // OpenRocket never writes DOCTYPE entities. Keep the predefined XML
    // entities (&amp; etc.) but bound any DTD-declared ones tightly.
    processEntities: { enabled: true, maxEntityCount: 64, maxTotalExpansions: 10_000 },
  });

  let parsedXml: unknown;
  try {
    parsedXml = parser.parse(xmlText);
  } catch (err) {
    throw new InvalidOrkFileError(`XML parse failed: ${(err as Error).message}`);
  }

  const rootEntries = Array.isArray(parsedXml) ? (parsedXml as unknown[]) : [parsedXml];
  const rootEntry =
    rootEntries.find((e) => {
      if (!e || typeof e !== 'object') return false;
      return Object.keys(e as Record<string, unknown>).some((k) => k !== ':@' && k[0] !== '?' && k[0] !== '!');
    }) ?? {};
  const rootInfo = orderedNodeToLegacy(rootEntry as Record<string, unknown>);
  if (!rootInfo.tag) {
    throw new InvalidOrkFileError('Missing root openrocket tag');
  }

  let rocketNode: Record<string, unknown>;
  // The rocket's own ordered child list of stages. Lifting the rocket node
  // through orderedListToPlain merges repeated <stage> elements into one
  // object, which silently kept only the first stage; the raw list keeps
  // every stage in document order.
  let rocketParts: unknown;
  if (rootInfo.tag === 'rocket') {
    rocketNode = rootInfo.plain;
    rocketParts = rocketNode.subcomponents;
  } else if (Array.isArray(rootInfo.plain.rocket) && (rootInfo.plain.rocket as unknown[]).length > 0) {
    const rocketChildren = rootInfo.plain.rocket as unknown[];
    rocketNode = orderedListToPlain(rocketChildren);
    rocketParts = rocketChildren
      .map((e) => (e && typeof e === 'object' && !Array.isArray(e) ? (e as Record<string, unknown>).subcomponents : undefined))
      .find((v) => v !== undefined);
  } else {
    throw new InvalidOrkFileError('Missing root openrocket tag');
  }

  const asText = (v: unknown, fallback: string): string => {
    if (v === undefined || v === null) return fallback;
    if (typeof v === 'object') {
      const inner = (v as Record<string, unknown>)['#text'];
      if (inner === undefined || inner === null || typeof inner === 'object') return fallback;
      const s = String(inner);
      return s.trim() !== '' ? s : fallback;
    }
    const s = String(v);
    return s.trim() !== '' ? s : fallback;
  };
  const rocketName = asText(rocketNode.name, 'Imported Rocket');
  const rocketMass = rocketNode.overridemass !== undefined ? parseNum(rocketNode.overridemass) : undefined;
  const rocketCg = rocketNode.overridecg !== undefined ? parseNum(rocketNode.overridecg) : undefined;
  const components: RocketComponent[] = [];
  const finishAreas = new Map<string, number>();
  let inParallelStage = false;
  const recordFinish = (sub: Record<string, unknown>, wettedAreaM2 = 0.01): void => {
    if (inParallelStage) return;
    const mapped = mapOrkFinish(typeof sub.finish === 'string' ? sub.finish : undefined);
    const weight = Number.isFinite(wettedAreaM2) && wettedAreaM2 > 0 ? wettedAreaM2 : 0.01;
    if (mapped) finishAreas.set(mapped, (finishAreas.get(mapped) ?? 0) + weight);
  };
  const parsedChutes: Array<{ chute: ParachuteComponent; deployEvent: string; deployAltitude: number }> = [];
  const pushFinTabMass = (
    sub: Record<string, unknown>,
    fins: { id: string; name: string; finCount: number; thickness: number; axialOffset: number; materialId: string },
    rootChord: number,
  ): void => {
    if (sub.overridemass !== undefined) return;
    const tabHeight = parseNum(sub.tabheight, 0);
    const tabLength = parseNum(sub.tablength, 0);
    if (!(tabHeight > 0 && tabLength > 0)) return;
    const density = fileDensity(sub) ?? STANDARD_MATERIALS[fins.materialId]?.density ?? 0;
    const tabMass = fins.finCount * tabHeight * tabLength * fins.thickness * density;
    if (!(tabMass > 0)) return;
    const tabComp: MassComponent = {
      id: `${fins.id}-tabs`,
      name: `${fins.name} tabs`,
      type: 'masscomponent',
      mass: tabMass,
      length: tabLength,
      axialOffset: Math.max(0, fins.axialOffset + Math.max(0, (rootChord - tabLength) / 2)),
      materialId: fins.materialId,
    };
    components.push(tabComp); stageOf[tabComp.id] = Math.max(0, currentStage);
  };

  /**
   * Reports a material substitution and, when the file's density is not the catalog's,
   * keeps the file's mass. The CG is pinned too: a bare mass override would otherwise
   * replace the shape's own centroid with a generic default.
   */
  const keepFileMaterial = (sub: Record<string, unknown>, comp: StructuralComponent): void => {
    const note = materialSubstitution(sub, comp.name, comp.materialId);
    const density = comp.massOverride === undefined ? uncataloguedDensity(sub, comp.materialId) : undefined;
    if (density !== undefined) {
      const { mass, localCG } = structuralMassAtDensity(comp, density);
      comp.massOverride = mass;
      comp.massOverrideSource = 'file-density';
      if (comp.type !== 'bodytube') { // a tube's default is already its centroid
        comp.cgOverride = localCG;
        comp.cgOverrideSource = 'geometry';
      }
    }
    if (note) {
      losses.defaulted.push(density !== undefined
        ? `${note} The file's density sets its mass, kept as a mass override (${((comp.massOverride ?? 0) * 1000).toFixed(1)} g); it does not change if you resize the part.`
        : note);
    }
  };

  const checkFinCantAndFillets = (sub: Record<string, unknown>, finName: string): void => {
    if (parseNum(sub.cant, 0) !== 0) {
      throw new InvalidOrkFileError(`Fin set '${finName}' is canted; import refused rather than flying it uncanted.`);
    }
    const filletRadius = parseNum(sub.filletradius, 0);
    if (filletRadius > 0) {
      const mm = (filletRadius * 1000).toFixed(1);
      losses.defaulted.push(
        `Fin root fillets on “${finName}” (radius ${mm} mm) are not modelled — their mass and interference drag are omitted; add a measured mass override if you weighed the fin can.`,
      );
    }
  };

  // Recursively collect components from subcomponents trees. `node` is the
  // ordered child list (preserveOrder format); each entry is one component
  // or container in exact document order.
  // Front station of the next chain part, from the nose tip (for `absolute` seats).
  let chainX = 0;
  // Pre-walk the parsed tree in the importer's own visit order to resolve auto radii.
  // Side assemblies (pods, parallel stages) form their own chains: an `auto`
  // radius never reaches across into, or out of, a pod.
  type RawRadius = { fore: number | 'auto' | undefined; aft: number | 'auto' | undefined; tube: boolean };
  const groups: RawRadius[][] = [[]];
  const visit: Array<{ group: number; index: number }> = [];
  const collect = (node: unknown, group: number): void => {
    if (!node) return;
    for (const e of Array.isArray(node) ? node : [node]) {
      if (!e || typeof e !== 'object') continue;
      const { tag, plain } = orderedNodeToLegacy(e as Record<string, unknown>);
      const push = (r: RawRadius) => { visit.push({ group, index: groups[group].length }); groups[group].push(r); };
      if (tag === 'nosecone') push({ fore: 0, aft: rawRadius(plain.aftradius) ?? 0.025, tube: false });
      else if (tag === 'bodytube') { const r = rawRadius(plain.radius) ?? 0.025; push({ fore: r, aft: r, tube: true }); }
      else if (tag === 'transition') push({ fore: rawRadius(plain.foreradius) ?? 0.025, aft: rawRadius(plain.aftradius) ?? 0.02, tube: false });
      if (plain.subcomponents && typeof plain.subcomponents === 'object') {
        if (tag === 'podset' || tag === 'parallelstage') { groups.push([]); collect(plain.subcomponents, groups.length - 1); }
        else collect(plain.subcomponents, group);
      }
    }
  };
  collect(rocketParts, 0);
  const resolved = groups.map(resolveChainRadii);
  const radii = visit.map((v) => resolved[v.group][v.index]);
  let chainIndex = 0;
  const nextRadius = () => {
    const r = radii[chainIndex++];
    if (!r) throw new InvalidOrkFileError('Internal error: the airframe chain changed between reading radii and parts; import refused rather than guessing diameters.');
    return r;
  };
  // Front of the last body tube (0 before the first): Astraea seats internal parts from it.
  let hostFront = 0;
  let pendingShoulder: InternalComponent | undefined;
  /** Rings listed before their inner tube take its outer diameter once the host's children are read. */
  function resolvePendingRings(ctx: OrkParent): void {
    for (const ring of ctx.pendingRings ?? []) {
      if (ctx.innerTubeOd === undefined) {
        losses.defaulted.push(`Centering ring “${ring.c.name}” has an automatic bore but no inner tube in its parent; imported as a solid ring (bulkhead mass).`);
        continue;
      }
      ring.c.innerDiameter = Math.min(ctx.innerTubeOd, (ring.c.outerDiameter ?? 0) * 0.999);
      if (ring.density !== undefined) {
        const od = ring.c.outerDiameter ?? 0, id = ring.c.innerDiameter;
        ring.c.massOverride = ring.density * Math.PI / 4 * (od * od - id * id) * ring.c.length;
      }
    }
  }
  function traverseSubcomponents(node: unknown, parentBodyTube?: OrkParent) {
    if (!node) return;

    const entries = Array.isArray(node) ? (node as unknown[]) : [node];

    for (const rawEntry of entries) {
      if (!rawEntry || typeof rawEntry !== 'object') continue;

      const { tag: key, plain: sub } = orderedNodeToLegacy(rawEntry as Record<string, unknown>);
      const name = asText(sub.name, key);
      const id = `ork-${key}-${Math.random().toString(36).substring(2, 9)}`;
      if (key === 'stage') { losses.mergedStages.push(name); currentStage = losses.mergedStages.length - 1; }
      else if (ORK_CONTAINERS.has(key)) losses.sideAssemblies.push(name);
      else if (!ORK_READ.has(key) && !key.endsWith('finset')) losses.skippedParts.push({ kind: key, name });

      if (key.endsWith('finset') && key !== 'trapezoidfinset' && key !== 'ellipticalfinset' && key !== 'freeformfinset') {
        throw new InvalidOrkFileError(`Unsupported fin geometry '${key}' on '${name}'; import refused rather than dropping the fins.`);
      }
      // Mass/CG overrides (coverage-10pct R5). OpenRocket semantics: an
      // override with `overridesubcomponents*` replaces the total of the
      // component and everything under it (motors excluded); without it, only
      // the component's own value. Group overrides are realised after the
      // parse as one named point mass; a component-own CG becomes cgOverride.
      const isAssembly = key === 'stage' || key === 'parallelstage' || key === 'podset';
      const groupMass = sub.overridemass !== undefined && (sub.overridesubcomponentsmass === true || isAssembly)
        ? parseNum(sub.overridemass) : undefined;
      const groupCg = sub.overridecg !== undefined && (sub.overridesubcomponentscg === true || isAssembly)
        ? parseNum(sub.overridecg) : undefined;
      const ownMass = sub.overridemass !== undefined && groupMass === undefined ? parseNum(sub.overridemass) : undefined;
      const ownCg = sub.overridecg !== undefined && groupCg === undefined ? parseNum(sub.overridecg) : undefined;
      const groupStart = components.length;
      let childrenDone = false;
      let pushedPrimary = false;

      if (key === 'nosecone') {
        const length = parseNum(sub.length, 0.15);
        const aftRadius = nextRadius().aft;
        recordFinish(sub, Math.PI * aftRadius * Math.hypot(aftRadius, length));
        const thickness = parseNum(sub.thickness, 0.002);
        const isFilled =
          String(sub.filled ?? '').trim().toLowerCase() === 'true'
          || String(sub.thickness ?? '').trim().toLowerCase() === 'filled';
        const hollowValid = !isFilled && thickness > 0 && thickness < aftRadius && length - thickness > 0;
        if (!isFilled && thickness > 0 && !hollowValid) {
          losses.defaulted.push(
            `Nose cone “${name || 'Nose Cone'}” wall thickness (${(thickness * 1000).toFixed(1)} mm) leaves no interior cavity; imported as solid.`,
          );
        }
        const mapped = mapNoseconeShape(sub.shape as string, sub.shapeparameter);

        const nose: NoseconeComponent = {
          id,
          name: name || 'Nose Cone',
          type: 'nosecone',
          shape: mapped.shape,
          length,
          baseDiameter: aftRadius * 2,
          wallThickness: hollowValid ? thickness : 0,
          isHollow: hollowValid,
          materialId: resolveMaterialId(sub, 'cardboard'),
          massOverride: ownMass,
          ...(mapped.shapeParameter !== undefined ? { shapeParameter: mapped.shapeParameter } : {}),
          ...(mapped.ogiveRadiusRatio !== undefined ? { ogiveRadiusRatio: mapped.ogiveRadiusRatio } : {}),
        };
        keepFileMaterial(sub, nose);
        components.push(nose); stageOf[nose.id] = Math.max(0, currentStage);
        pushedPrimary = true;
        const noseFront = chainX;
        chainX += length;
        // Parts inside the nose cone (OpenRocket allows them) are seated from the nose itself.
        if (sub.subcomponents && typeof sub.subcomponents === 'object') {
          const ctx: OrkParent = { length, outerDiameter: aftRadius * 2, innerDiameter: hollowValid ? Math.max(0, 2 * (aftRadius - thickness)) : 0, frontAbs: noseFront, base: noseFront - hostFront, pendingRings: [] };
          traverseSubcomponents(sub.subcomponents, ctx);
          resolvePendingRings(ctx);
          childrenDone = true;
        }
        // Nose shoulder: OpenRocket counts its mass with the nose. It sits inside
        // the next body tube, so it is added there as a coupler-like internal part.
        const shoulderLen = parseNum(sub.aftshoulderlength, 0);
        const shoulderR = parseNum(sub.aftshoulderradius, 0);
        if (shoulderLen > 0 && shoulderR > 0 && sub.overridemass !== undefined) {
          losses.defaulted.push(`Nose shoulder on “${nose.name}” is counted in the nose's mass override (OpenRocket includes it), so it is not added again.`);
        } else if (shoulderLen > 0 && shoulderR > 0) {
          const rawShoulderT = parseNum(sub.aftshoulderthickness, thickness);
          const t = rawShoulderT > 0 ? rawShoulderT : (thickness > 0 ? thickness : Math.min(0.002, shoulderR * 0.5));
          pendingShoulder = {
            id: `${id}-shoulder`, name: `${nose.name} shoulder`, type: 'internal', part: 'tubecoupler',
            length: shoulderLen, outerDiameter: 2 * shoulderR, innerDiameter: Math.max(0, 2 * (shoulderR - t)),
            axialOffset: 0, materialId: nose.materialId,
          };
          const shoulderDensity = uncataloguedDensity(sub, nose.materialId);
          if (shoulderDensity !== undefined) {
            const od = 2 * shoulderR, bore = pendingShoulder.innerDiameter ?? 0;
            pendingShoulder.massOverride = shoulderDensity * Math.PI / 4 * (od * od - bore * bore) * shoulderLen;
            pendingShoulder.massOverrideSource = 'file-density';
          }
          if (String(sub.aftshouldercapped ?? '').toLowerCase() === 'true') {
            losses.defaulted.push(`Nose shoulder cap on “${nose.name}” is not modelled; the open shoulder's mass is counted.`);
          }
        }
      } else if (key === 'bodytube') {
        const length = parseNum(sub.length, 0.4);
        const radius = nextRadius().aft;
        // OpenRocket builders frequently use zero-length or zero-diameter phantom
        // body tubes as invisible structural containers. Skip the illegal empty
        // cylinder while preserving axial station, children, and any explicit mass override.
        if (!(length > 0) || !(radius > 0)) {
          const tubeLabel = name || 'Body Tube';
          const phantomFront = chainX;
          losses.skippedParts.push({ kind: 'phantom-bodytube', name: tubeLabel });
          if (length > 0) {
            losses.defaulted.push(`Phantom body tube “${tubeLabel}” (${(length * 1000).toFixed(1)} mm long, zero diameter) was dropped; downstream components shift forward by ${(length * 1000).toFixed(1)} mm.`);
          }
          if (sub.motormount !== undefined) {
            losses.defaulted.push(`Phantom body tube “${tubeLabel}” carried a motor mount flag that was dropped because its length or diameter is zero.`);
          }
          if (ownMass !== undefined && ownMass > 0) {
            const massLen = 0.01;
            const cgShift = ownCg !== undefined && Number.isFinite(ownCg) ? ownCg - massLen / 2 : 0;
            const phantomMass: MassComponent = {
              id: `${id}-mass`,
              name: `${tubeLabel} (mass)`,
              type: 'masscomponent',
              mass: ownMass,
              length: massLen,
              axialOffset: Math.max(0, phantomFront - hostFront + cgShift),
              materialId: 'cardboard',
            };
            components.push(phantomMass);
            stageOf[phantomMass.id] = Math.max(0, currentStage);
            losses.defaulted.push(`Phantom body tube “${tubeLabel}” mass override (${(ownMass * 1000).toFixed(1)} g) preserved as a point mass at its axial station.`);
          } else if (ownCg !== undefined) {
            losses.defaulted.push(`Phantom body tube “${tubeLabel}” CG override was dropped because the tube has zero length or diameter.`);
          }
          if (sub.subcomponents && typeof sub.subcomponents === 'object') {
            const phantomCtx: OrkParent = {
              length: Math.max(0, length),
              outerDiameter: 0,
              innerDiameter: 0,
              frontAbs: phantomFront,
              base: phantomFront - hostFront,
              hostTube: parentBodyTube?.hostTube,
              pendingRings: [],
            };
            traverseSubcomponents(sub.subcomponents, phantomCtx);
            resolvePendingRings(phantomCtx);
          }
          childrenDone = true;
        } else {
        recordFinish(sub, 2 * Math.PI * radius * length);
        const rawThick = parseNum(sub.thickness, 0.0015);
        const thickness = rawThick > 0 && rawThick < radius ? rawThick : Math.min(0.002, radius * 0.5);
        if (!(rawThick > 0)) {
          losses.defaulted.push(`Body tube “${name || 'Body Tube'}” had zero wall thickness; defaulted to ${(thickness * 1000).toFixed(1)} mm (outer diameter preserved).`);
        } else if (rawThick >= radius) {
          losses.defaulted.push(`Body tube “${name || 'Body Tube'}” wall thickness exceeded radius; defaulted to ${(thickness * 1000).toFixed(1)} mm (outer diameter preserved).`);
        }

        const tube: BodyTubeComponent = {
          id,
          name: name || 'Body Tube',
          type: 'bodytube',
          length,
          outerDiameter: radius * 2,
          innerDiameter: Math.max(0, (radius - thickness) * 2),
          materialId: resolveMaterialId(sub, 'cardboard'),
          massOverride: ownMass,
        };
        if (sub.motormount !== undefined) tube.isMotorMount = true;
        keepFileMaterial(sub, tube);
        components.push(tube); stageOf[tube.id] = Math.max(0, currentStage);
        pushedPrimary = true;
        if (pendingShoulder) {
          components.push(pendingShoulder); stageOf[pendingShoulder.id] = Math.max(0, currentStage);
          pendingShoulder = undefined;
        }
        const tubeFront = chainX;
        hostFront = tubeFront;
        chainX += length;

        if (sub.subcomponents) {
          const ctx: OrkParent = { length, outerDiameter: radius * 2, innerDiameter: tube.innerDiameter, frontAbs: tubeFront, base: 0, hostTube: tube, pendingRings: [] };
          traverseSubcomponents(sub.subcomponents, ctx);
          resolvePendingRings(ctx);
        }
        childrenDone = true; // Already traversed children
        }
      } else if (key === 'transition') {
        const length = parseNum(sub.length, 0.05);
        const r = nextRadius();
        const foreRadius = r.fore;
        const aftRadius = r.aft;
        if (!(length > 0) || !(Math.max(foreRadius, aftRadius) > 0)) {
          const transLabel = name || 'Transition';
          const phantomFront = chainX;
          losses.skippedParts.push({ kind: 'phantom-transition', name: transLabel });
          if (length > 0) {
            losses.defaulted.push(`Phantom transition “${transLabel}” (${(length * 1000).toFixed(1)} mm long, zero diameter) was dropped; downstream components shift forward by ${(length * 1000).toFixed(1)} mm.`);
          }
          if (ownMass !== undefined && ownMass > 0) {
            const massLen = 0.01;
            const cgShift = ownCg !== undefined && Number.isFinite(ownCg) ? ownCg - massLen / 2 : 0;
            const phantomMass: MassComponent = {
              id: `${id}-mass`,
              name: `${transLabel} (mass)`,
              type: 'masscomponent',
              mass: ownMass,
              length: massLen,
              axialOffset: Math.max(0, phantomFront - hostFront + cgShift),
              materialId: 'cardboard',
            };
            components.push(phantomMass);
            stageOf[phantomMass.id] = Math.max(0, currentStage);
            losses.defaulted.push(`Phantom transition “${transLabel}” mass override (${(ownMass * 1000).toFixed(1)} g) preserved as a point mass at its axial station.`);
          } else if (ownCg !== undefined) {
            losses.defaulted.push(`Phantom transition “${transLabel}” CG override was dropped because the transition has zero length or diameter.`);
          }
          if (sub.subcomponents && typeof sub.subcomponents === 'object') {
            const phantomCtx: OrkParent = {
              length: Math.max(0, length),
              outerDiameter: 0,
              innerDiameter: 0,
              frontAbs: phantomFront,
              base: phantomFront - hostFront,
              hostTube: parentBodyTube?.hostTube,
              pendingRings: [],
            };
            traverseSubcomponents(sub.subcomponents, phantomCtx);
            resolvePendingRings(phantomCtx);
          }
          childrenDone = true;
        } else {
        recordFinish(sub, Math.PI * (foreRadius + aftRadius) * Math.hypot(foreRadius - aftRadius, length));
        const thickness = parseNum(sub.thickness, 0.0015);
        const isFilled =
          String(sub.filled ?? '').trim().toLowerCase() === 'true'
          || String(sub.thickness ?? '').trim().toLowerCase() === 'filled';
        const rMax = Math.max(foreRadius, aftRadius);
        const hollowValid = !isFilled && thickness > 0 && thickness < rMax;
        if (!isFilled && thickness > 0 && !hollowValid) {
          losses.defaulted.push(`Transition “${name || 'Transition'}” wall thickness exceeded radius; imported as solid.`);
        }
        const rawShape = typeof sub.shape === 'string' ? sub.shape.trim().toLowerCase() : '';
        const transitionShape: TransitionShape | undefined =
          rawShape === 'ogive'
            ? 'ogive'
            : rawShape === 'parabolic'
              ? 'parabolic'
              : rawShape === 'haack'
                ? 'haack'
                : rawShape === 'ellipsoid' || rawShape === 'elliptical'
                  ? 'elliptical'
                  : undefined;

        const transition: TransitionComponent = {
          id,
          name: name || 'Transition',
          type: 'transition',
          length,
          foreDiameter: foreRadius * 2,
          aftDiameter: aftRadius * 2,
          wallThickness: hollowValid ? thickness : 0,
          isHollow: hollowValid,
          ...(transitionShape ? { shape: transitionShape } : {}),
          materialId: resolveMaterialId(sub, 'cardboard'),
          massOverride: ownMass,
        };
        keepFileMaterial(sub, transition);
        components.push(transition); stageOf[transition.id] = Math.max(0, currentStage);
        pushedPrimary = true;
        const transitionFront = chainX;
        chainX += length;
        if (sub.subcomponents && typeof sub.subcomponents === 'object') {
          const rMin = Math.min(foreRadius, aftRadius);
          const ctx: OrkParent = { length, outerDiameter: 2 * rMin, innerDiameter: hollowValid ? Math.max(0, 2 * (rMin - thickness)) : 0, frontAbs: transitionFront, base: transitionFront - hostFront, pendingRings: [] };
          traverseSubcomponents(sub.subcomponents, ctx);
          resolvePendingRings(ctx);
          childrenDone = true;
        }
        }
      } else if (key === 'trapezoidfinset') {
        const finName = name || 'Trapezoidal Fins';
        checkFinCantAndFillets(sub, finName);
        const finCount = Math.max(1, Math.min(24, Math.round(parseNum(sub.fincount, 3))));
        const rootChord = parseNum(sub.rootchord, 0.08);
        const rawTipChord = parseNum(sub.tipchord, 0.03);
        const tipChord = Math.max(0, rawTipChord);
        const span = parseNum(sub.height, 0.06);
        if (!(rootChord > 0) || !(span > 0)) {
          losses.skippedParts.push({ kind: 'phantom-finset', name: finName });
          if (ownMass !== undefined && ownMass > 0) {
            const phantomMass: MassComponent = {
              id: `${id}-mass`,
              name: `${finName} (mass)`,
              type: 'masscomponent',
              mass: ownMass,
              length: 0.01,
              axialOffset: seatOffset(sub, parentBodyTube, 0.01, finName, 'Phantom fin set', 0, losses),
              materialId: resolveMaterialId(sub, 'balsa'),
            };
            components.push(phantomMass);
            stageOf[phantomMass.id] = Math.max(0, currentStage);
            losses.defaulted.push(`Phantom fin set “${finName}” mass override (${(ownMass * 1000).toFixed(1)} g) preserved as a point mass.`);
          } else if (parseNum(sub.tablength, 0) > 0 && parseNum(sub.tabheight, 0) > 0) {
            losses.defaulted.push(`Phantom fin set “${finName}” fin-tab mass was dropped because the fin has zero chord or span.`);
          }
        } else {
          if (rawTipChord < 0) {
            losses.defaulted.push(`Fin set “${finName}” had negative tip chord (${(rawTipChord * 1000).toFixed(1)} mm); clamped to 0.`);
          }
          recordFinish(sub, finCount * (rootChord + tipChord) * span);
          const sweepLength = parseNum(sub.sweeplength, 0.02);
          const rawThickness = parseNum(sub.thickness, 0.002);
          const thickness = rawThickness > 0 ? rawThickness : 0.002;
          if (!(rawThickness > 0)) {
            losses.defaulted.push(`Fin set “${finName}” had zero thickness; defaulted to 2.0 mm.`);
          }
          const crossSection = mapFinCrossSection(sub.crosssection as string);
          const axialOffset = finSeatOffset(sub, parentBodyTube, rootChord, name);

          if (sweepLength < 0) {
            // Forward-swept trapezoid fins are represented losslessly as freeform polygons.
            const pts: FinPoint[] = tipChord > 1e-6
              ? [{ x: 0, y: 0 }, { x: sweepLength, y: span }, { x: sweepLength + tipChord, y: span }, { x: rootChord, y: 0 }]
              : [{ x: 0, y: 0 }, { x: sweepLength, y: span }, { x: rootChord, y: 0 }];
            try {
              analyzeFreeformPlanform(pts);
            } catch (err) {
              throw new InvalidOrkFileError(`Forward-swept fin set '${finName}' cannot be imported: ${(err as Error).message.replace(/^vehicle geometry: freeform fin /, '')}`);
            }
            const fins: FreeformFinSetComponent = {
              id,
              name: finName,
              type: 'freeformfinset',
              finCount,
              points: pts,
              thickness,
              crossSection,
              axialOffset,
              materialId: resolveMaterialId(sub, 'balsa'),
              massOverride: sub.overridemass !== undefined ? parseNum(sub.overridemass) : undefined,
            };
            keepFileMaterial(sub, fins);
        components.push(fins); stageOf[fins.id] = Math.max(0, currentStage);
            pushedPrimary = true;
            pushFinTabMass(sub, fins, rootChord);
            losses.defaulted.push(
              `Forward-swept trapezoidal fin set “${finName}” (sweep ${(sweepLength * 1000).toFixed(1)} mm) imported as an equivalent freeform polygon.`,
            );
          } else {
            const fins: TrapezoidFinSetComponent = {
              id,
              name: finName,
              type: 'trapezoidfinset',
              finCount,
              rootChord,
              tipChord,
              span,
              sweepLength,
              thickness,
              crossSection,
              axialOffset,
              materialId: resolveMaterialId(sub, 'balsa'),
              massOverride: sub.overridemass !== undefined ? parseNum(sub.overridemass) : undefined,
            };
            keepFileMaterial(sub, fins);
        components.push(fins); stageOf[fins.id] = Math.max(0, currentStage);
            pushedPrimary = true;
            pushFinTabMass(sub, fins, rootChord);
          }
        }
      } else if (key === 'ellipticalfinset') {
        const finName = name || 'Elliptical Fins';
        checkFinCantAndFillets(sub, finName);
        const finCount = Math.max(1, Math.min(24, Math.round(parseNum(sub.fincount, 3))));
        const rootChord = parseNum(sub.rootchord, 0.08);
        const span = parseNum(sub.height, 0.06);
        if (!(rootChord > 0) || !(span > 0)) {
          losses.skippedParts.push({ kind: 'phantom-finset', name: finName });
          if (ownMass !== undefined && ownMass > 0) {
            const phantomMass: MassComponent = {
              id: `${id}-mass`,
              name: `${finName} (mass)`,
              type: 'masscomponent',
              mass: ownMass,
              length: 0.01,
              axialOffset: seatOffset(sub, parentBodyTube, 0.01, finName, 'Phantom fin set', 0, losses),
              materialId: resolveMaterialId(sub, 'balsa'),
            };
            components.push(phantomMass);
            stageOf[phantomMass.id] = Math.max(0, currentStage);
            losses.defaulted.push(`Phantom fin set “${finName}” mass override (${(ownMass * 1000).toFixed(1)} g) preserved as a point mass.`);
          } else if (parseNum(sub.tablength, 0) > 0 && parseNum(sub.tabheight, 0) > 0) {
            losses.defaulted.push(`Phantom fin set “${finName}” fin-tab mass was dropped because the fin has zero chord or span.`);
          }
        } else {
          recordFinish(sub, finCount * 0.5 * Math.PI * rootChord * span);
          const rawThickness = parseNum(sub.thickness, 0.002);
          const thickness = rawThickness > 0 ? rawThickness : 0.002;
          if (!(rawThickness > 0)) {
            losses.defaulted.push(`Fin set “${finName}” had zero thickness; defaulted to 2.0 mm.`);
          }

          const axialOffset = finSeatOffset(sub, parentBodyTube, rootChord, name);

          const fins: EllipticalFinSetComponent = {
            id,
            name: finName,
            type: 'ellipticalfinset',
            finCount,
            rootChord,
            span,
            thickness,
            axialOffset,
            materialId: resolveMaterialId(sub, 'balsa'),
            massOverride: sub.overridemass !== undefined ? parseNum(sub.overridemass) : undefined,
          };
          keepFileMaterial(sub, fins);
        components.push(fins); stageOf[fins.id] = Math.max(0, currentStage);
          pushedPrimary = true;
          pushFinTabMass(sub, fins, rootChord);
        }
      } else if (key === 'freeformfinset') {
        const finName = name || 'Freeform Fins';
        checkFinCantAndFillets(sub, finName);
        const points = parseFinPoints(sub.finpoints, name);
        // OpenRocket allows freeform fins mounted on curved noses/transitions or
        // overhanging tapering boattails to end slightly above or below y = 0.
        // Close or project such trailing roots cleanly onto y = 0 and disclose it.
        if (points.length >= 2) {
          if (Math.abs(points[0].y) < 1e-6) points[0] = { x: points[0].x, y: 0 };
          const lastIdx = points.length - 1;
          const lastPt = points[lastIdx];
          if (Math.abs(lastPt.y) < 1e-6) {
            points[lastIdx] = { x: lastPt.x, y: 0 };
          } else if (points[0].x === 0 && points[0].y === 0 && lastPt.x > 0 && lastPt.y > 0) {
            points.push({ x: lastPt.x, y: 0 });
            losses.defaulted.push(
              `Freeform fin set “${finName}” ended ${(lastPt.y * 1000).toFixed(1)} mm above the body root; closed vertically to y = 0.`,
            );
          } else if (points[0].x === 0 && points[0].y === 0 && lastPt.x > 0 && lastPt.y < 0) {
            const polyArea = (pts: readonly FinPoint[]) => {
              let s = 0;
              for (let i = 0; i < pts.length; i++) {
                const a = pts[i];
                const b = pts[(i + 1) % pts.length];
                s += a.x * b.y - b.x * a.y;
              }
              return Math.abs(s) * 0.5;
            };
            const areaBefore = polyArea(points);
            const prevPt = points[lastIdx - 1];
            if (prevPt && prevPt.y > 0) {
              const t = prevPt.y / (prevPt.y - lastPt.y);
              const xZero = prevPt.x + t * (lastPt.x - prevPt.x);
              points[lastIdx] = { x: xZero, y: 0 };
            } else {
              points[lastIdx] = { x: lastPt.x, y: 0 };
            }
            const areaAfter = polyArea(points);
            const lostPct = areaBefore > 1e-12 ? Math.max(0, ((areaBefore - areaAfter) / areaBefore) * 100) : 0;
            losses.defaulted.push(
              `Freeform fin set “${finName}” dipped ${(-lastPt.y * 1000).toFixed(1)} mm below the body root (boattail overhang); clipped trailing edge to y = 0 (~${lostPct.toFixed(1)}% planform area removed).`,
            );
          }
        }
        let rootChord: number;
        let planformArea: number;
        try {
          const analyzed = analyzeFreeformPlanform(points);
          rootChord = analyzed.rootChord;
          planformArea = analyzed.area;
        } catch (err) {
          throw new InvalidOrkFileError(`Freeform fin set '${name}' cannot be imported: ${(err as Error).message.replace(/^vehicle geometry: freeform fin /, '')}`);
        }
        const finCount = Math.max(1, Math.min(24, Math.round(parseNum(sub.fincount, 3))));
        recordFinish(sub, 2 * finCount * planformArea);
        const rawThickness = parseNum(sub.thickness, 0.002);
        const thickness = rawThickness > 0 ? rawThickness : 0.002;
        if (!(rawThickness > 0)) {
          losses.defaulted.push(`Fin set “${finName}” had zero thickness; defaulted to 2.0 mm.`);
        }
        const fins: FreeformFinSetComponent = {
          id,
          name: finName,
          type: 'freeformfinset',
          finCount,
          points,
          thickness,
          crossSection: mapFinCrossSection(sub.crosssection as string),
          axialOffset: finSeatOffset(sub, parentBodyTube, rootChord, name),
          materialId: resolveMaterialId(sub, 'balsa'),
          massOverride: sub.overridemass !== undefined ? parseNum(sub.overridemass) : undefined,
        };
        keepFileMaterial(sub, fins);
        components.push(fins); stageOf[fins.id] = Math.max(0, currentStage);
        pushedPrimary = true;
        pushFinTabMass(sub, fins, rootChord);
      } else if (key === 'launchlug') {
        const radius = parseNum(sub.radius, 0);
        const length = parseNum(sub.length, 0.03);
        const thickness = parseNum(sub.thickness, 0.001);
        const count = Math.max(1, Math.round(parseNum(sub.instancecount, 1)));
        if (radius > 0 && parentBodyTube?.hostTube) {
          parentBodyTube.hostTube.launchLugDiameter = Math.max(parentBodyTube.hostTube.launchLugDiameter ?? 0, radius * 2);
        }
        const density = fileDensity(sub) ?? STANDARD_MATERIALS[resolveMaterialId(sub, 'cardboard')]?.density ?? 0;
        const derivedMass = radius > 0 && length > 0 && thickness > 0
          ? count * density * Math.PI * (radius * radius - Math.max(0, radius - thickness) ** 2) * length
          : 0;
        const lugMass = ownMass !== undefined ? ownMass : derivedMass;
        if (lugMass > 0) {
          const massComp: MassComponent = {
            id,
            name: name || 'Launch Lug',
            type: 'masscomponent',
            mass: lugMass,
            length: Math.max(1e-4, length),
            axialOffset: seatOffset(sub, parentBodyTube, length, name, 'Launch lug', 0, losses),
            materialId: resolveMaterialId(sub, 'cardboard'),
          };
          components.push(massComp); stageOf[massComp.id] = Math.max(0, currentStage);
          pushedPrimary = true;
        }
      } else if (key === 'railbutton') {
        // OpenRocket `<height>` (or legacy `<totalheight>`) is the total button height
        // from the body surface to the top of the outer flange; `<baseheight>` and
        // `<flangeheight>` are sub-heights already included within `<height>`.
        // Compute the exact stepped projected frontal area and pass an equivalent
        // `(effectiveWidth, totalHeight)` pair preserving both total height and area.
        const od = parseNum(sub.outerdiameter, 0);
        const idRaw = parseNum(sub.innerdiameter, 0);
        const baseHeight = Math.max(0, parseNum(sub.baseheight, 0));
        const flangeHeight = Math.max(0, parseNum(sub.flangeheight, 0));
        const explicitHeight = parseNum(sub.totalheight, 0) || parseNum(sub.height, 0);
        const totalHeight = explicitHeight > 0 ? explicitHeight : baseHeight + flangeHeight;
        if (od > 0 && totalHeight > 0 && parentBodyTube?.hostTube) {
          const flangeSum = Math.min(totalHeight, baseHeight + flangeHeight);
          const neckHeight = Math.max(0, totalHeight - flangeSum);
          const idEff = idRaw > 0 && idRaw <= od ? idRaw : od;
          const projectedArea = od * flangeSum + idEff * neckHeight;
          const effectiveWidth = projectedArea / totalHeight;
          const prevArea = (parentBodyTube.hostTube.railGuideDiameter ?? 0)
            * (parentBodyTube.hostTube.railGuideHeight ?? 0);
          if (projectedArea > prevArea) {
            parentBodyTube.hostTube.railGuideDiameter = effectiveWidth;
            parentBodyTube.hostTube.railGuideHeight = totalHeight;
            const label = name || 'Rail Button';
            const effMm = (effectiveWidth * 1000).toFixed(1);
            const hMm = (totalHeight * 1000).toFixed(1);
            const areaMm2 = (projectedArea * 1e6).toFixed(1);
            losses.defaulted.push(
              Math.abs(effectiveWidth - od) > 1e-6
                ? `Rail button “${label}” converted to an equivalent-area rail guide (${effMm} mm × ${hMm} mm = ${areaMm2} mm² frontal area on “${parentBodyTube.hostTube.name}”).`
                : `Rail button “${label}” mapped to rail guide (${effMm} mm × ${hMm} mm on “${parentBodyTube.hostTube.name}”).`,
            );
          }
        }
        if (ownMass !== undefined && ownMass > 0) {
          const massComp: MassComponent = {
            id,
            name: name || 'Rail Button',
            type: 'masscomponent',
            mass: ownMass,
            length: Math.max(1e-4, od || 0.01),
            axialOffset: seatOffset(sub, parentBodyTube, Math.max(1e-4, od || 0.01), name, 'Rail button', 0, losses),
            materialId: resolveMaterialId(sub, 'cardboard'),
          };
          components.push(massComp); stageOf[massComp.id] = Math.max(0, currentStage);
          pushedPrimary = true;
        }
      } else if (key === 'parachute') {
        const diameter = parseNum(sub.diameter, 0.3);
        if (!(diameter > 0)) {
          const chuteLabel = name || 'Parachute';
          losses.skippedParts.push({ kind: 'phantom-parachute', name: chuteLabel });
          const explicitMass = ownMass !== undefined
            ? ownMass
            : sub.mass !== undefined ? parseNum(sub.mass) : 0;
          if (explicitMass > 0) {
            const phantomMass: MassComponent = {
              id: `${id}-mass`,
              name: `${chuteLabel} (mass)`,
              type: 'masscomponent',
              mass: explicitMass,
              length: parseNum(sub.length, 0.05) || 0.05,
              axialOffset: seatOffset(sub, parentBodyTube, parseNum(sub.length, 0.05), chuteLabel, 'Phantom parachute', 0.05, losses),
              materialId: resolveMaterialId(sub, 'cardboard'),
            };
            components.push(phantomMass);
            stageOf[phantomMass.id] = Math.max(0, currentStage);
            losses.defaulted.push(`Phantom parachute “${chuteLabel}” mass (${(explicitMass * 1000).toFixed(1)} g) preserved as a point mass.`);
          }
          const deployEvent = String(sub.deployevent ?? '').trim().toLowerCase();
          if (deployEvent && deployEvent !== 'never') {
            losses.defaulted.push(`Phantom parachute “${chuteLabel}” deploy event (${deployEvent}) was dropped because its diameter is zero.`);
          }
        } else {
        const cd = parseNum(sub.cd, 0.8);
        if (!(cd > 0)) {
          losses.defaulted.push(`Parachute “${name || 'Parachute'}” had non-positive Cd (${cd}); defaulted to 0.8.`);
        }
        // OpenRocket derives a canopy's mass from its surface density and area plus its
        // shroud lines (line density × count × length); an override wins.
        const surface = fileDensity(sub);
        const lineMat = sub.linematerial as Record<string, unknown> | undefined;
        const lineDensity = lineMat && typeof lineMat === 'object' ? parseNum(lineMat['@_density'], 0) : 0;
        const derived = surface !== undefined
          ? surface * Math.PI * (diameter / 2) ** 2 + lineDensity * parseNum(sub.linecount, 0) * parseNum(sub.linelength, 0)
          : undefined;
        const mass = sub.overridemass !== undefined ? parseNum(sub.overridemass) : sub.mass !== undefined ? parseNum(sub.mass) : derived !== undefined && derived > 0 ? derived : 0.02;

        const parachute: ParachuteComponent = {
          id,
          name: name || 'Parachute',
          type: 'parachute',
          diameter,
          cd: cd > 0 ? cd : 0.8,
          mass,
          axialOffset: seatOffset(sub, parentBodyTube, parseNum(sub.length, 0.05), name, 'Parachute', 0.05, losses),
          materialId: resolveMaterialId(sub, 'cardboard'),
        };
        // OpenRocket's deploy event decides the role (coverage-10pct R13); role
        // assignment is resolved after traversal so multiple altitude- or
        // apogee-deployed parachutes do not collide in recoveryChutes.
        const deployEvent = String(sub.deployevent ?? '').trim().toLowerCase();
        const deployAltitude = deployEvent === 'altitude' ? parseNum(sub.deployaltitude, NaN) : NaN;
        parsedChutes.push({ chute: parachute, deployEvent, deployAltitude });
        components.push(parachute); stageOf[parachute.id] = Math.max(0, currentStage);
        pushedPrimary = true;
        }
      } else if (key === 'masscomponent') {
        const mass = parseNum(sub.overridemass ?? sub.mass, 0.015);
        const length = parseNum(sub.length, 0.03);

        const massComp: MassComponent = {
          id,
          name: name || 'Mass Component',
          type: 'masscomponent',
          mass,
          length,
          axialOffset: seatOffset(sub, parentBodyTube, length, name, 'Mass component', 0.05, losses),
          materialId: resolveMaterialId(sub, 'cardboard'),
        };
        components.push(massComp); stageOf[massComp.id] = Math.max(0, currentStage);
        pushedPrimary = true;
      }

      else if (INTERNAL_PART_KINDS.includes(key as InternalPartKind)) {
        const part = key as InternalPartKind;
        if (!parentBodyTube) {
          throw new InvalidOrkFileError(`${INTERNAL_PART_LABELS[part]} '${name}' is not inside a body tube; import refused rather than guessing where its mass sits.`);
        }
        const length = Math.max(1e-4, parseNum(sub.length, 0.01));
        const outerR = radiusOf(sub.outerradius);
        const autoOuter = parentBodyTube.innerDiameter / 2;
        const od = 2 * (outerR ?? autoOuter);
        let idia: number | undefined;
        let autoBore = false;
        if (part === 'centeringring') {
          const r = radiusOf(sub.innerradius);
          idia = r !== undefined ? 2 * r : parentBodyTube.innerTubeOd;
          if (idia === undefined) idia = 0; // resolved after the host's children (pendingRings)
          autoBore = r === undefined && parentBodyTube.innerTubeOd === undefined;
        } else if (part === 'bulkhead') {
          idia = 0;
        } else if (part === 'innertube' || part === 'tubecoupler' || part === 'engineblock') {
          const t = parseNum(sub.thickness, Number.NaN);
          const ri = radiusOf(sub.innerradius);
          idia = ri !== undefined ? 2 * ri : Number.isFinite(t) ? Math.max(0, od - 2 * t) : Math.max(0, od - 0.003);
        }
        const internal: InternalComponent = {
          id,
          name: name || INTERNAL_PART_LABELS[part],
          type: 'internal',
          part,
          length,
          axialOffset: seatOffset(sub, parentBodyTube, length, name, INTERNAL_PART_LABELS[part], 0, losses),
          materialId: resolveMaterialId(sub, part === 'shockcord' || part === 'streamer' ? 'cardboard' : 'cardboard'),
        };
        let phantomInternal = false;
        if (part === 'shockcord' || part === 'streamer') {
          // Line (kg/m) or surface (kg/m²) density from the file, times cord length or strip area.
          // An explicit <overridemass>0.0</overridemass> (mass accounted for in a parent assembly)
          // is valid; missing density/size without an override still fails closed.
          const density = fileDensity(sub);
          const size = part === 'shockcord' ? parseNum(sub.cordlength, Number.NaN) : parseNum(sub.striplength, Number.NaN) * parseNum(sub.stripwidth, Number.NaN);
          const hasOverride = sub.overridemass !== undefined;
          const m = hasOverride ? parseNum(sub.overridemass, Number.NaN) : (density !== undefined && Number.isFinite(size) ? density * size : Number.NaN);
          if (hasOverride ? !(Number.isFinite(m) && m >= 0) : !(m > 0)) {
            throw new InvalidOrkFileError(`${INTERNAL_PART_LABELS[part]} '${name}' has no usable mass (needs a material density and ${part === 'shockcord' ? 'cord length' : 'strip size'}); import refused rather than dropping its mass.`);
          }
          internal.mass = m;
          if (part === 'streamer') {
            internal.stripLengthM = parseNum(sub.striplength, 0) || undefined;
            internal.stripWidthM = parseNum(sub.stripwidth, 0) || undefined;
          }
        } else if (!(od > 0)) {
          phantomInternal = true;
          losses.skippedParts.push({ kind: `phantom-${part}`, name: internal.name });
          if (part === 'innertube' && sub.motormount !== undefined) {
            losses.defaulted.push(`Phantom inner tube “${internal.name}” carried a motor mount flag that was dropped because its outer diameter is zero.`);
          }
          if (ownMass !== undefined && ownMass > 0) {
            const phantomMass: MassComponent = {
              id: `${id}-mass`,
              name: `${internal.name} (mass)`,
              type: 'masscomponent',
              mass: ownMass,
              length,
              axialOffset: internal.axialOffset,
              materialId: internal.materialId,
            };
            components.push(phantomMass);
            stageOf[phantomMass.id] = Math.max(0, currentStage);
            losses.defaulted.push(`Phantom ${INTERNAL_PART_LABELS[part]} “${internal.name}” mass override (${(ownMass * 1000).toFixed(1)} g) preserved as a point mass.`);
          }
        } else {
          internal.outerDiameter = od;
          internal.innerDiameter = Math.max(0, Math.min(idia ?? 0, od * 0.999));
          if (ownMass !== undefined) internal.massOverride = ownMass;
          else {
            // Keep the file's mass when its material is not one Astraea knows within 5 %.
            const density = uncataloguedDensity(sub, internal.materialId);
            if (density !== undefined) {
              internal.massOverride = density * Math.PI / 4 * (od * od - internal.innerDiameter * internal.innerDiameter) * length;
              internal.massOverrideSource = 'file-density';
              losses.defaulted.push(`${INTERNAL_PART_LABELS[part]} “${internal.name}”: material density ${density} kg/m³ is not in Astraea's catalog; its file mass (${(internal.massOverride * 1000).toFixed(1)} g) is kept as a mass override.`);
            } else {
              const note = materialSubstitution(sub, internal.name, internal.materialId);
              if (note) losses.defaulted.push(note);
            }
          }
          if (autoBore) {
            parentBodyTube.pendingRings ??= [];
            parentBodyTube.pendingRings.push({ c: internal, density: internal.massOverride !== undefined && sub.overridemass === undefined ? uncataloguedDensity(sub, internal.materialId) : undefined });
          }
          if (part === 'innertube') {
            if (sub.motormount !== undefined) internal.isMotorMount = true;
            parentBodyTube.innerTubeOd = Math.max(parentBodyTube.innerTubeOd ?? 0, od);
          }
        }
        if (!phantomInternal) {
          components.push(internal); stageOf[internal.id] = Math.max(0, currentStage);
          pushedPrimary = true;
        }
        if (sub.subcomponents && typeof sub.subcomponents === 'object' && part === 'innertube') {
          // Parts nested in an inner tube (even a phantom one) are seated relative to it.
          const inner: OrkParent = {
            length,
            outerDiameter: phantomInternal ? 0 : od,
            innerDiameter: phantomInternal ? 0 : (internal.innerDiameter ?? 0),
            frontAbs: parentBodyTube.frontAbs + internal.axialOffset - parentBodyTube.base,
            base: internal.axialOffset,
            pendingRings: [],
          };
          traverseSubcomponents(sub.subcomponents, inner);
          resolvePendingRings(inner);
          childrenDone = true;
        }
      }

      // Subcomponents under stages, etc.
      let parallelCollapsed = false;
      if (!childrenDone && sub.subcomponents && typeof sub.subcomponents === 'object') {
        if (key === 'parallelstage') {
          // Fail closed when a parallel-stage / strap-on booster contains any
          // motor mount or motor: collapsing it to dead mass would silently drop
          // side-booster thrust and propellant mass.
          const hasMotorMount = (node: unknown): boolean => {
            if (Array.isArray(node)) return node.some(hasMotorMount);
            if (!node || typeof node !== 'object') return false;
            for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
              const lk = k.toLowerCase();
              if (lk === 'motormount' || lk === 'motor') return true;
              if (hasMotorMount(v)) return true;
            }
            return false;
          };
          if (hasMotorMount(sub)) {
            throw new InvalidOrkFileError(
              `OpenRocket parallel-stage / strap-on booster motor mounts are not supported (in "${name}"); side-booster thrust and motor mass cannot be simulated accurately.`,
            );
          }
          // A parallel stage (side booster / external housing) is NOT part of the
          // main axial airframe chain. Traverse its subcomponents in isolation to
          // keep auto-radii in sync and extract its exact mass & CG, then fold it
          // onto the host body tube as a disclosed mass component instead of
          // splicing side nosecones/rear cones into the main body chain.
          const savedX = chainX, savedHost = hostFront;
          const savedCompLen = components.length;
          const savedGroupsLen = groupOverrides.length;
          const savedChutesLen = parsedChutes.length;
          const savedPendingShoulder = pendingShoulder;
          const savedInParallel = inParallelStage;
          inParallelStage = true;
          pendingShoulder = undefined;
          try {
            traverseSubcomponents(sub.subcomponents, undefined);
          } finally {
            inParallelStage = savedInParallel;
            chainX = savedX;
            hostFront = savedHost;
            pendingShoulder = savedPendingShoulder;
          }
          const podComponents = components.splice(savedCompLen);
          const podGroups = groupOverrides.splice(savedGroupsLen);
          parsedChutes.splice(savedChutesLen);
          const instanceCount = Math.max(1, Math.round(parseNum(sub.instancecount, 1)));
          let unitMass = 0;
          let podLength = 0;
          let unitCg = 0;
          if (podComponents.length > 0) {
            const podMeasured: MeasuredMassGroup[] = [];
            for (const g of podGroups) {
              if (g.massKg === undefined && g.cgM === undefined) continue;
              if (!g.wholeVehicle && g.ids.length === 0) continue;
              podMeasured.push({
                name: g.name,
                ...(g.wholeVehicle ? {} : { componentIds: g.ids }),
                ...(g.massKg !== undefined ? { massKg: g.massKg } : {}),
                ...(g.cgM !== undefined ? { cgFromFrontM: g.cgM } : {}),
                source: 'openrocket',
              });
            }
            try {
              const podRollup = aggregateVehicleMass({
                id: 'ork-parallelstage',
                name,
                version: '1.0',
                author: '',
                components: podComponents,
                ...(podMeasured.length > 0 ? { measuredMass: podMeasured } : {}),
              });
              unitMass = podRollup.totalMass;
              podLength = podRollup.totalLength;
              unitCg = podRollup.cg;
            } catch {
              // All-zero-mass pod assembly: sum axial lengths directly and keep 0 mass.
              for (const pc of podComponents) {
                if (pc.type === 'nosecone' || pc.type === 'bodytube' || pc.type === 'transition') {
                  podLength += pc.length;
                }
              }
              unitMass = 0;
              unitCg = podLength / 2;
            }
          }
          if (groupMass !== undefined && Number.isFinite(groupMass) && groupMass >= 0) {
            unitMass = groupMass;
          }
          if (groupCg !== undefined && Number.isFinite(groupCg)) {
            unitCg = groupCg;
          }
          const totalMass = instanceCount * unitMass;
          const effPodLength = Math.max(0.01, podLength);
          let seatStart = 0;
          if (parentBodyTube) {
            seatStart = seatOffset(sub, parentBodyTube, effPodLength, name, 'Parallel stage', 0, losses);
          } else {
            const rawOff = sub.axialoffset ?? sub.position;
            if (rawOff !== undefined) {
              const rec = rawOff !== null && typeof rawOff === 'object' ? (rawOff as Record<string, unknown>) : undefined;
              const val = parseNum(rec ? rec['#text'] : rawOff, 0);
              const method = String(rec?.['@_method'] ?? rec?.['@_type'] ?? 'top').toLowerCase();
              if (method === 'top' || method === 'absolute') seatStart = Math.max(0, val);
              else seatStart = Math.max(0, chainX - effPodLength + val);
            }
          }
          if (podComponents.length > 0 || groupMass !== undefined) {
            const massLen = Math.min(0.02, effPodLength);
            const cgOffset = Math.max(0, seatStart + unitCg - massLen / 2);
            const massComp: MassComponent = {
              id,
              name: instanceCount > 1 ? `${name} (×${instanceCount} parallel stage)` : `${name} (parallel stage)`,
              type: 'masscomponent',
              mass: totalMass,
              length: massLen,
              axialOffset: cgOffset,
              materialId: 'cardboard',
            };
            components.push(massComp);
            stageOf[massComp.id] = Math.max(0, currentStage);
          }
          losses.defaulted.push(
            `Parallel stage “${name}” (${instanceCount}× side assembly, ${(totalMass * 1000).toFixed(1)} g total): mass and CG preserved at its axial seat; side-mounted external aerodynamics are not modelled.`,
          );
          parallelCollapsed = true;
        } else if (key === 'podset') {
          // A side pod does not advance the main airframe's stations.
          const savedX = chainX, savedHost = hostFront;
          traverseSubcomponents(sub.subcomponents, undefined);
          chainX = savedX; hostFront = savedHost;
        } else {
          traverseSubcomponents(sub.subcomponents, parentBodyTube);
        }
      }

      if (!parallelCollapsed) {
        if (ownCg !== undefined && pushedPrimary && components.length > groupStart && !isAssembly) {
          // Mutate in place so post-traversal references (e.g. parsedChutes,
          // pendingRings, hostTube) stay attached to the component in `components`.
          components[groupStart].cgOverride = ownCg;
          delete components[groupStart].cgOverrideSource; // this CG was stated in the file
        }
        if (groupMass !== undefined || groupCg !== undefined) {
          const memberIds = components.slice(groupStart).map((c) => c.id);
          if (memberIds.length > 0) {
            groupOverrides.push({ name, ids: memberIds, massKg: groupMass, cgM: groupCg });
          } else if (!pushedPrimary && !isAssembly) {
            // Phantom part with an active group override and zero surviving children:
            // preserve positive group mass as a point mass instead of silently dropping it.
            if (groupMass !== undefined && groupMass > 0) {
              const massLen = 0.01;
              const cgShift = groupCg !== undefined && Number.isFinite(groupCg) ? groupCg - massLen / 2 : 0;
              const phantomGroupMass: MassComponent = {
                id: `${id}-groupmass`,
                name: `${name} (group mass)`,
                type: 'masscomponent',
                mass: groupMass,
                length: massLen,
                axialOffset: Math.max(0, chainX - hostFront + cgShift),
                materialId: 'cardboard',
              };
              components.push(phantomGroupMass);
              stageOf[phantomGroupMass.id] = Math.max(0, currentStage);
              losses.defaulted.push(
                `Phantom component “${name}” group mass override (${(groupMass * 1000).toFixed(1)} g) preserved as a point mass at its axial station.`,
              );
            } else {
              losses.defaulted.push(
                `Phantom component “${name}” group mass/CG override had no surviving child components and was dropped.`,
              );
            }
          }
        }
      }
    }
  }
  const groupOverrides: { name: string; ids: string[]; massKg?: number; cgM?: number; wholeVehicle?: boolean }[] = [];

  // Start traversal from stage or rocket root
  if (rocketParts) {
    traverseSubcomponents(rocketParts);
  }

  // Resolve OpenRocket parachute deploy events onto Astraea's single drogue +
  // single main slots cleanly, with explicit disclosure when multiple chutes
  // share an altitude or apogee deployment event (e.g. main + payload chutes).
  {
    const dragArea = (p: ParachuteComponent) => p.cd * Math.PI * (p.diameter / 2) ** 2;
    const apogeeChutes = parsedChutes.filter((e) => e.deployEvent === 'apogee');
    const altitudeChutes = parsedChutes.filter((e) => e.deployEvent === 'altitude');
    const convertToMassOnly = (chute: ParachuteComponent) => {
      const idx = components.findIndex((c) => c.id === chute.id);
      if (idx < 0) return;
      const massComp: MassComponent = {
        id: chute.id,
        name: chute.name,
        type: 'masscomponent',
        mass: chute.mass,
        length: chute.packedLengthM ?? 0.05,
        axialOffset: chute.axialOffset,
        materialId: chute.materialId,
        ...(chute.cgOverride === undefined ? {} : { cgOverride: chute.cgOverride }),
      };
      components[idx] = massComp;
    };

    if (apogeeChutes.length === 1) {
      apogeeChutes[0].chute.deployRole = 'drogue';
    } else if (apogeeChutes.length > 1) {
      const ranked = [...apogeeChutes].sort((a, b) => {
        const diff = dragArea(b.chute) - dragArea(a.chute);
        if (Math.abs(diff) > 1e-12) return diff;
        return b.chute.mass - a.chute.mass;
      });
      const primary = ranked[0];
      primary.chute.deployRole = 'drogue';
      // When no altitude chute claims the main slot, leaving extra apogee
      // chutes as automatic ParachuteComponents would cause resolveRecoveryChutes
      // to silently promote the first extra chute to Main. Convert them to
      // inert mass components so "kept for mass only" matches flight behavior.
      if (altitudeChutes.length === 0) {
        for (const extra of ranked.slice(1)) convertToMassOnly(extra.chute);
      }
      const allNames = apogeeChutes.map((e) => `“${e.chute.name}”`).join(', ');
      const otherNames = ranked.slice(1).map((e) => `“${e.chute.name}”`).join(', ');
      losses.defaulted.push(
        `Multiple apogee-deployed parachutes in the file (${allNames}); “${primary.chute.name}” (largest drag area) is assigned as the drogue parachute and ${otherNames} kept for mass only.`,
      );
    }

    if (altitudeChutes.length === 1) {
      const only = altitudeChutes[0];
      only.chute.deployRole = 'main';
      if (Number.isFinite(only.deployAltitude) && only.deployAltitude > 0) {
        only.chute.deployAltitudeM = only.deployAltitude;
      } else if (Number.isFinite(only.deployAltitude)) {
        losses.defaulted.push(
          `Parachute “${only.chute.name}” has a non-positive deploy altitude (${only.deployAltitude} m) in the file; Astraea will use the flight's main-deployment altitude setting.`,
        );
      }
    } else if (altitudeChutes.length > 1) {
      const ranked = [...altitudeChutes].sort((a, b) => {
        const diff = dragArea(b.chute) - dragArea(a.chute);
        if (Math.abs(diff) > 1e-12) return diff;
        const aAlt = Number.isFinite(a.deployAltitude) ? a.deployAltitude : Infinity;
        const bAlt = Number.isFinite(b.deployAltitude) ? b.deployAltitude : Infinity;
        return aAlt - bAlt;
      });
      const primary = ranked[0];
      primary.chute.deployRole = 'main';
      if (Number.isFinite(primary.deployAltitude) && primary.deployAltitude > 0) {
        primary.chute.deployAltitudeM = primary.deployAltitude;
      } else if (Number.isFinite(primary.deployAltitude)) {
        losses.defaulted.push(
          `Parachute “${primary.chute.name}” has a non-positive deploy altitude (${primary.deployAltitude} m) in the file; Astraea will use the flight's main-deployment altitude setting.`,
        );
      }
      const secondary = ranked.slice(1);
      let promotedDrogue: (typeof altitudeChutes)[number] | undefined;
      if (apogeeChutes.length === 0 && Number.isFinite(primary.deployAltitude)) {
        const higher = secondary
          .filter((e) => Number.isFinite(e.deployAltitude) && e.deployAltitude > primary.deployAltitude)
          .sort((a, b) => b.deployAltitude - a.deployAltitude)[0];
        if (higher) {
          higher.chute.deployRole = 'drogue';
          if (higher.deployAltitude > 0) higher.chute.deployAltitudeM = higher.deployAltitude;
          promotedDrogue = higher;
        }
      }
      const allNames = altitudeChutes.map((e) => `“${e.chute.name}”`).join(', ');
      const massOnly = secondary.filter((e) => e !== promotedDrogue);
      if (apogeeChutes.length === 0 && !promotedDrogue) {
        for (const extra of massOnly) convertToMassOnly(extra.chute);
      }
      const parts: string[] = [`“${primary.chute.name}” (largest drag area) is assigned as the main parachute`];
      if (promotedDrogue) {
        parts.push(`higher-altitude “${promotedDrogue.chute.name}” (${promotedDrogue.deployAltitude} m) is assigned as the drogue parachute`);
      }
      if (massOnly.length > 0) {
        parts.push(`${massOnly.map((e) => `“${e.chute.name}”`).join(', ')} kept for mass only`);
      }
      losses.defaulted.push(`Multiple altitude-deployed parachutes in the file (${allNames}); ${parts.join(', ')}.`);
    }
  }

  if (components.length === 0) {
    throw new InvalidOrkFileError('No recognizable rocket components found in file');
  }
  if (rocketMass !== undefined || rocketCg !== undefined) {
    groupOverrides.push({ name: rocketName, ids: [], massKg: rocketMass, cgM: rocketCg, wholeVehicle: true });
  }
  // Innermost groups were pushed first, whole-vehicle last, so outer groups
  // see inner measurements already applied.
  const measuredMass = buildMeasuredMassGroups(components, groupOverrides, losses);
  for (const c of components) if (stageOf[c.id] === undefined) stageOf[c.id] = Math.max(0, currentStage);

  // Calibrated aero merges contiguous body tubes into one body run and allows
  // at most one rail-guide / launch-lug set per merged run. Consolidate any
  // duplicate protuberances within a contiguous body-tube run onto the first
  // tube in that run.
  let runHost: BodyTubeComponent | undefined;
  for (const c of components) {
    if (c.type === 'bodytube') {
      const hasProt = (c.launchLugDiameter ?? 0) > 0 || (c.railGuideDiameter ?? 0) > 0 || (c.railGuideHeight ?? 0) > 0;
      if (!runHost) {
        if (hasProt) runHost = c;
      } else if (hasProt) {
        if ((c.launchLugDiameter ?? 0) > 0) {
          runHost.launchLugDiameter = Math.max(runHost.launchLugDiameter ?? 0, c.launchLugDiameter!);
          delete c.launchLugDiameter;
        }
        const childRailArea = (c.railGuideDiameter ?? 0) * (c.railGuideHeight ?? 0);
        const hostRailArea = (runHost.railGuideDiameter ?? 0) * (runHost.railGuideHeight ?? 0);
        if ((c.railGuideDiameter ?? 0) > 0 || (c.railGuideHeight ?? 0) > 0) {
          if (childRailArea > hostRailArea) {
            runHost.railGuideDiameter = c.railGuideDiameter;
            runHost.railGuideHeight = c.railGuideHeight;
          } else if (hostRailArea === 0) {
            if ((c.railGuideDiameter ?? 0) > 0) {
              runHost.railGuideDiameter = Math.max(runHost.railGuideDiameter ?? 0, c.railGuideDiameter!);
            }
            if ((c.railGuideHeight ?? 0) > 0) {
              runHost.railGuideHeight = Math.max(runHost.railGuideHeight ?? 0, c.railGuideHeight!);
            }
          }
          delete c.railGuideDiameter;
          delete c.railGuideHeight;
        }
      }
    } else if (c.type === 'nosecone' || c.type === 'transition') {
      runHost = undefined;
    }
  }

  let surfaceFinish: string | undefined;
  if (finishAreas.size === 1) {
    surfaceFinish = [...finishAreas.keys()][0];
  } else if (finishAreas.size > 1) {
    let totalArea = 0;
    let weightedRoughness = 0;
    for (const [finish, area] of finishAreas.entries()) {
      totalArea += area;
      weightedRoughness += area * (FINISH_ROUGHNESS_UM[finish] ?? 60);
    }
    const meanUm = totalArea > 0 ? weightedRoughness / totalArea : 60;
    surfaceFinish = finishForRoughnessUm(meanUm);
    losses.defaulted.push(`Mixed OpenRocket surface finishes imported as “${surfaceFinish}” (wetted-area-weighted roughness ${meanUm.toFixed(0)} µm).`);
  }

  return {
    vehicle: {
      id: `vehicle-${Date.now()}`,
      name: rocketName,
      version: '1.0',
      author: asText(rocketNode.designer, 'OpenRocket Import'),
      notes: 'Imported from OpenRocket (.ork)',
      components,
      ...(surfaceFinish !== undefined ? { surfaceFinish } : {}),
      ...(measuredMass !== undefined ? { measuredMass } : {}),
    },
    losses,
    stages: (() => {
      const facts = orkStageFacts(xmlText);
      const n = Math.max(facts.length, 1);
      return Array.from({ length: n }, (_, k) => ({
        ...(facts[k] ?? { name: 'Stage 1' }),
        componentIds: components.filter((c) => (stageOf[c.id] ?? 0) === k).map((c) => c.id),
      }));
    })(),
  };
}

/**
 * Minimal deterministic XML rendering for the .ork document.
 *
 * The plain-object XMLBuilder cannot emit heterogeneous sibling elements in
 * a caller-chosen order (array items inherit the array key as their tag),
 * and the ordered-JS builder in this fast-xml-builder version silently
 * drops ALL attributes — which would destroy material identity on import.
 * So the exporter renders the fixed OpenRocket structure directly: every
 * string here is either a literal tag, a numeric field, or a user-provided
 * name/material id, all of which are escaped below.
 */
function escXmlText(value: unknown): string {
  const str = typeof value === 'string'
    ? value
    : typeof value === 'number' || typeof value === 'boolean'
      ? String(value)
      : '';
  return str.replace(/[&<>]/g, (c) => (c === '&' ? '&amp;' : c === '<' ? '&lt;' : '&gt;'));
}

function escXmlAttr(value: unknown): string {
  return escXmlText(value).replace(/"/g, '&quot;');
}

function topOffset(value: number, depth: number): string {
  // OpenRocket ignores bare offsets and falls back to its own placement.
  return '  '.repeat(depth) + `<axialoffset method="top">${escXmlText(value)}</axialoffset>`;
}

/** Text-only element (`<tag>value</tag>`) rendered at an absolute depth. */
function textEl(tag: string, value: unknown, depth: number): string {
  return '  '.repeat(depth) + `<${tag}>${escXmlText(value)}</${tag}>`;
}

/**
 * Structural element with optional attributes. `children` are pre-rendered
 * strings at their own absolute depths (depth + 1 for direct children).
 */
function el(tag: string, attrs: Record<string, unknown> | undefined, children: string[], depth: number): string {
  const attrStr = attrs
    ? ' ' + Object.entries(attrs).map(([k, v]) => `${k}="${escXmlAttr(v)}"`).join(' ')
    : '';
  const ind = '  '.repeat(depth);
  if (children.length === 0) return `${ind}<${tag}${attrStr}/>`;
  return `${ind}<${tag}${attrStr}>\n${children.join('\n')}\n${ind}</${tag}>`;
}

/** Structural material element (`<material type="bulk" density="…">id</material>`). */
function materialXml(materialId: string | undefined, depth: number): string {
  if (!materialId) return '';
  const catalogued = STANDARD_MATERIALS[materialId];
  const attrs: Record<string, unknown> = { type: 'bulk' };
  if (catalogued) attrs.density = catalogued.density;
  return el('material', attrs, ['  '.repeat(depth + 1) + escXmlText(materialId)], depth);
}

export interface ExportOrkOptions {
  /** Fallback main-parachute deployment altitude (m AGL) when the component itself has no `deployAltitudeM`. */
  mainDeployAltitudeM?: number;
}

/**
 * Exports a RocketVehicle to an OpenRocket (.ork) ZIP archive containing rocket.ork XML
 */
export async function exportToOrk(vehicle: RocketVehicle, options?: ExportOrkOptions): Promise<Uint8Array> {
  const zip = new JSZip();

  // Every kind the importer understands is exported in a SINGLE ORDERED PASS
  // over vehicle.components so the .ork document order matches the axial chain.
  // Multiple fin sets and fin sets on upper/middle body tubes nest under their
  // preceding body tube (`finHost`) in exact document order; fin sets ahead of
  // the first body tube fail closed rather than guessing attachment.
  type ElementSpec = { tag: string; kids: string[]; inner?: string[] };
  const specs: ElementSpec[] = [];
  let finHost: ElementSpec | null = null;
  let finHostLength = 0;
  let lastAxialWasTransition = false;
  // OpenRocket only accepts parachutes and mass parts inside a body tube or nose cone;
  // Astraea places them from the start of the enclosing tube before them, which matches
  // OpenRocket's top-referenced offset inside that tube.
  let innerHost: ElementSpec | null = null;
  const placeInner = (spec: ElementSpec, name: string): void => {
    if (!innerHost) throw new Error(`OpenRocket export refuses '${name}' ahead of the nose cone and first body tube; OpenRocket keeps internal parts inside a component.`);
    (innerHost.inner ??= []).push(el(spec.tag, undefined, spec.kids.map((k) => '  ' + k), 7));
  };

  for (const comp of vehicle.components) {
    if (comp.type === 'nosecone') {
      const orkShapeTag =
        comp.shape === 'vonkarman' || comp.shape === 'lvhaack'
          ? 'haack'
          : comp.shape === 'powerlaw'
            ? 'power'
            : comp.shape.toUpperCase();
      const kids = [
        textEl('name', comp.name, 6),
        textEl('shape', orkShapeTag, 6),
        textEl('length', comp.length, 6),
        textEl('aftradius', comp.baseDiameter / 2, 6),
        // Native OpenRocket solid encoding (SymmetricComponentSaver.java):
        // `<thickness>filled</thickness>` rather than a separate `<filled>` tag.
        textEl('thickness', comp.isHollow ? comp.wallThickness : 'filled', 6),
      ];
      if (comp.shape === 'vonkarman') {
        kids.push(textEl('shapeparameter', 0, 6));
      } else if (comp.shape === 'lvhaack') {
        kids.push(textEl('shapeparameter', 0.333333, 6));
      } else if (comp.shape === 'powerlaw') {
        kids.push(textEl('shapeparameter', comp.shapeParameter ?? 0.5, 6));
      } else if (comp.shape === 'secantogive') {
        kids.push(textEl('shapeparameter', comp.ogiveRadiusRatio ?? 1.5, 6));
      }
      if (comp.massOverride !== undefined) kids.push(textEl('overridemass', comp.massOverride, 6));
      if (comp.cgOverride !== undefined) kids.push(textEl('overridecg', comp.cgOverride, 6));
      const mat = materialXml(comp.materialId, 6);
      if (mat) kids.push(mat);
      const noseSpec: ElementSpec = { tag: 'nosecone', kids };
      specs.push(noseSpec);
      lastAxialWasTransition = false;
      // Parts before the first body tube sit inside the nose cone; their offsets are from the nose tip.
      if (!innerHost) innerHost = noseSpec;
    } else if (comp.type === 'bodytube') {
      const kids = [
        textEl('name', comp.name, 6),
        textEl('length', comp.length, 6),
        textEl('radius', comp.outerDiameter / 2, 6),
        textEl('thickness', (comp.outerDiameter - comp.innerDiameter) / 2, 6),
      ];
      if (comp.massOverride !== undefined) kids.push(textEl('overridemass', comp.massOverride, 6));
      if (comp.cgOverride !== undefined) kids.push(textEl('overridecg', comp.cgOverride, 6));
      const mat = materialXml(comp.materialId, 6);
      if (mat) kids.push(mat);
      if (comp.isMotorMount === true) {
        kids.push(el('motormount', undefined, [textEl('ignitionevent', 'automatic', 7), textEl('ignitiondelay', 0, 7), textEl('overhang', 0, 7)], 6));
      }
      specs.push({ tag: 'bodytube', kids });
      finHost = specs[specs.length - 1];
      finHostLength = comp.length;
      innerHost = finHost;
      lastAxialWasTransition = false;
    } else if (comp.type === 'transition') {
      const kids = [
        textEl('name', comp.name, 6),
        ...(comp.shape ? [textEl('shape', comp.shape === 'elliptical' ? 'ellipsoid' : comp.shape, 6)] : []),
        textEl('length', comp.length, 6),
        textEl('foreradius', comp.foreDiameter / 2, 6),
        textEl('aftradius', comp.aftDiameter / 2, 6),
        textEl('thickness', comp.isHollow ? comp.wallThickness : 'filled', 6),
      ];
      if (comp.massOverride !== undefined) kids.push(textEl('overridemass', comp.massOverride, 6));
      if (comp.cgOverride !== undefined) kids.push(textEl('overridecg', comp.cgOverride, 6));
      const mat = materialXml(comp.materialId, 6);
      if (mat) kids.push(mat);
      specs.push({ tag: 'transition', kids });
      lastAxialWasTransition = true;
    } else if (comp.type === 'trapezoidfinset' || comp.type === 'ellipticalfinset' || comp.type === 'freeformfinset') {
      if (!finHost) {
        throw new Error(`OpenRocket export requires fin set '${comp.name}' after a body tube; refusing to change its attachment.`);
      }
      if (lastAxialWasTransition && comp.axialOffset >= finHostLength - 1e-9) {
        throw new Error(`OpenRocket export cannot place fin set '${comp.name}' past the aft end of its host body tube across an intervening transition; refusing to reorder geometry.`);
      }
      if (comp.type === 'freeformfinset') {
        // Validate before writing: an outline the engine refuses is not exported.
        try {
          analyzeFreeformPlanform(comp.points);
        } catch (err) {
          throw new Error(`OpenRocket export refuses freeform fin set '${comp.name}': ${(err as Error).message.replace(/^vehicle geometry: freeform fin /, '')}`);
        }
      }
      const finKids =
        comp.type === 'freeformfinset'
          ? [
              textEl('name', comp.name, 8),
              textEl('fincount', comp.finCount, 8),
              textEl('thickness', comp.thickness, 8),
              textEl('crosssection', comp.crossSection.toLowerCase(), 8),
              '        <finpoints>',
              ...comp.points.map((p) => `          <point x="${p.x}" y="${p.y}"/>`),
              '        </finpoints>',
            ]
        : comp.type === 'trapezoidfinset'
          ? [
              textEl('name', comp.name, 8),
              textEl('fincount', comp.finCount, 8),
              textEl('rootchord', comp.rootChord, 8),
              textEl('tipchord', comp.tipChord, 8),
              textEl('height', comp.span, 8),
              textEl('sweeplength', comp.sweepLength, 8),
              textEl('thickness', comp.thickness, 8),
              textEl('crosssection', comp.crossSection.toLowerCase(), 8),
            ]
          : [
              textEl('name', comp.name, 8),
              textEl('fincount', comp.finCount, 8),
              textEl('rootchord', comp.rootChord, 8),
              textEl('height', comp.span, 8),
              textEl('thickness', comp.thickness, 8),
            ];
      if (comp.massOverride !== undefined) finKids.push(textEl('overridemass', comp.massOverride, 8));
      if (comp.cgOverride !== undefined) finKids.push(textEl('overridecg', comp.cgOverride, 8));
      if (comp.axialOffset !== undefined) finKids.push(topOffset(comp.axialOffset, 8));
      const finMat = materialXml(comp.materialId, 8);
      if (finMat) finKids.push(finMat);
      (finHost.inner ??= []).push(el(comp.type, undefined, finKids, 7));
    } else if (comp.type === 'parachute') {
      const kids = [
        textEl('name', comp.name, 6),
        textEl('diameter', comp.diameter, 6),
        textEl('cd', comp.cd, 6),
        textEl('overridemass', comp.mass, 6),
      ];
      // Write the event Astraea flies (explicit role, else the list-order rule):
      // without it OpenRocket opens the chute at the motor's ejection charge.
      const roles = recoveryChutes(vehicle.components);
      if (roles.drogue?.id === comp.id) {
        kids.push(textEl('deployevent', 'apogee', 6));
      } else if (roles.main?.id === comp.id) {
        kids.push(textEl('deployevent', 'altitude', 6));
        const deployAlt =
          comp.deployAltitudeM !== undefined && Number.isFinite(comp.deployAltitudeM) && comp.deployAltitudeM > 0
            ? comp.deployAltitudeM
            : options?.mainDeployAltitudeM !== undefined && Number.isFinite(options.mainDeployAltitudeM) && options.mainDeployAltitudeM > 0
              ? options.mainDeployAltitudeM
              : undefined;
        if (deployAlt !== undefined) {
          kids.push(textEl('deployaltitude', deployAlt, 6));
        }
      }
      if (comp.axialOffset !== undefined) kids.push(topOffset(comp.axialOffset, 6));
      // OpenRocket expects a surface material here. A bulk material has
      // incompatible units. Keep the explicit mass and omit that material.
      placeInner({ tag: 'parachute', kids }, comp.name);
    } else if (comp.type === 'masscomponent') {
      const kids = [
        textEl('name', comp.name, 6),
        textEl('mass', comp.mass, 6),
        textEl('length', comp.length, 6),
      ];
      if (comp.axialOffset !== undefined) kids.push(topOffset(comp.axialOffset, 6));
      const mat = materialXml(comp.materialId, 6);
      if (mat) kids.push(mat);
      placeInner({ tag: 'masscomponent', kids }, comp.name);
    } else if (comp.type === 'internal') {
      const kids = [textEl('name', comp.name, 6), textEl('length', comp.length, 6)];
      if (comp.part === 'shockcord' || comp.part === 'streamer') {
        // The mass goes over as an override: OpenRocket derives it from cord length or strip area otherwise.
        kids.push(textEl('overridemass', comp.mass ?? 0, 6));
        if (comp.part === 'streamer' && comp.stripLengthM && comp.stripWidthM) {
          kids.push(textEl('striplength', comp.stripLengthM, 6), textEl('stripwidth', comp.stripWidthM, 6));
        }
      } else {
        kids.push(textEl('outerradius', (comp.outerDiameter ?? 0) / 2, 6));
        if (comp.part === 'centeringring') kids.push(textEl('innerradius', (comp.innerDiameter ?? 0) / 2, 6));
        else if (comp.part !== 'bulkhead') kids.push(textEl('thickness', ((comp.outerDiameter ?? 0) - (comp.innerDiameter ?? 0)) / 2, 6));
        if (comp.massOverride !== undefined) kids.push(textEl('overridemass', comp.massOverride, 6));
        if (comp.part === 'innertube' && comp.isMotorMount) {
          kids.push(el('motormount', undefined, [textEl('ignitionevent', 'automatic', 7), textEl('ignitiondelay', 0, 7), textEl('overhang', 0, 7)], 6));
        }
      }
      kids.push(topOffset(comp.axialOffset, 6));
      const mat = materialXml(comp.materialId, 6);
      if (mat) kids.push(mat);
      placeInner({ tag: comp.part, kids }, comp.name);
    }
  }
  for (const spec of specs) if (spec.inner?.length) spec.kids.push(el('subcomponents', undefined, spec.inner, 6));

  const componentXml = specs.map((s) => el(s.tag, undefined, s.kids, 5));

  const stageKids: string[] = [textEl('name', 'Sustainer Stage', 4)];
  if (vehicle.measuredMass && vehicle.measuredMass.length > 0) {
    const allIds = new Set(vehicle.components.map((c) => c.id));
    const single = vehicle.measuredMass.length === 1 ? vehicle.measuredMass[0] : undefined;
    const isWhole = single !== undefined && (
      !single.componentIds || single.componentIds.length === 0
      || (single.componentIds.length === allIds.size && single.componentIds.every((id) => allIds.has(id)))
    );
    if (!isWhole || !single) {
      throw new Error('OpenRocket export supports one whole-vehicle measured mass/CG override; use an Astraea project to preserve per-group overrides.');
    }
    if (single.massKg !== undefined) {
      stageKids.push(textEl('overridemass', single.massKg, 4));
      stageKids.push(textEl('overridesubcomponentsmass', 'true', 4));
    }
    if (single.cgFromFrontM !== undefined) {
      stageKids.push(textEl('overridecg', single.cgFromFrontM, 4));
      stageKids.push(textEl('overridesubcomponentscg', 'true', 4));
    }
  }
  stageKids.push(el('subcomponents', undefined, componentXml, 4));

  const xmlOutput = [
    '<?xml version="1.0" encoding="utf-8"?>',
    el(
      'openrocket',
      { version: '1.9', creator: 'Astraea Rocket Engineering Workstation' },
      [
        el('rocket', undefined, [
          textEl('name', vehicle.name, 2),
          textEl('designer', vehicle.author || 'Astraea User', 2),
          el('subcomponents', undefined, [
            el('stage', undefined, stageKids, 3),
          ], 2),
        ], 1),
      ],
      0
    ),
  ].join('\n');

  zip.file('rocket.ork', xmlOutput);

  return await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}
