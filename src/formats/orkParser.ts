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
} from '../core/types';
import { decodeXmlText, emptyImportLosses, type ImportLosses } from './importLosses';
import { aggregateVehicleMass } from '../core/mass';
import { recoveryChutes } from '../sim/parachuteRoles';

export class InvalidOrkFileError extends Error {
  constructor(message: string) {
    super(`Invalid OpenRocket (.ork) file: ${message}`);
    this.name = 'InvalidOrkFileError';
  }
}

/**
 * Maps OpenRocket nosecone shape string to Astraea shape
 */
function mapNoseconeShape(orkShape: string | undefined): NoseconeShape {
  const shape = (orkShape || '').toUpperCase();
  if (shape.includes('CONICAL')) return 'conical';
  if (shape.includes('PARABOLIC') || shape.includes('POWER')) return 'parabolic';
  if (shape.includes('HAACK') || shape.includes('VONKARMAN') || shape.includes('VON_KARMAN')) return 'vonkarman';
  if (shape.includes('ELLIPSOID') || shape.includes('ELLIPTICAL')) return 'elliptical';
  return 'ogive';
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
 * (Astraea's own exporter) means "top". `fallback` applies when the file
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
 * Realise an OpenRocket group mass/CG override (stage or component with
 * subcomponent override) as one named point mass, so the group's total mass
 * and CG equal the file's values. The group's members are its own parsed
 * components (motors excluded, as in OpenRocket). A target lighter than the
 * members, or a CG-only override (which needs mass to move the CG), is refused
 * rather than approximated.
 */
function applyGroupOverride(
  components: RocketComponent[],
  g: { name: string; ids: string[]; massKg?: number; cgM?: number; subcomponentMass: boolean },
  losses: ImportLosses,
): void {
  const rollup = aggregateVehicleMass({ id: 'ork-override', name: g.name, version: '1.0', author: '', components });
  const members = rollup.components.filter((r) => g.ids.includes(r.id));
  if (members.length === 0) return;
  const m0 = members.reduce((a, r) => a + r.mass, 0);
  const x0 = members.reduce((a, r) => a + r.mass * r.globalCG, 0) / m0;
  const front = Math.min(...members.map((r) => r.axialStart));
  const target = g.massKg === undefined ? m0 : g.subcomponentMass ? g.massKg : m0 + g.massKg;
  const xTarget = g.cgM === undefined ? x0 : front + g.cgM;
  const dm = target - m0;
  const tol = 1e-9 * Math.max(1, target);
  if (dm < -tol) {
    throw new InvalidOrkFileError(`Unsupported mass override on '${g.name}': ${target.toFixed(5)} kg is lighter than its ${m0.toFixed(5)} kg of parts; import refused rather than removing mass.`);
  }
  if (dm <= tol) {
    if (Math.abs(xTarget - x0) > 1e-9) {
      throw new InvalidOrkFileError(`Unsupported CG-only override on '${g.name}': moving the CG without changing mass is not modelled; import refused rather than changing the mass properties.`);
    }
    return;
  }
  const xp = (target * xTarget - m0 * x0) / dm;
  const length = 0.01;
  // Mass components are placed from the start of the last body tube before
  // them (from the nose tip before the first tube). Insert the point mass
  // right after the last tube that starts at or ahead of its station, so its
  // offset is never negative (a project file refuses a negative offset).
  const isTube = (id: string) => components.find((c) => c.id === id)?.type === 'bodytube';
  const tubes = rollup.components.filter((r) => isTube(r.id));
  const host = [...tubes].reverse().find((r) => r.axialStart <= xp - length / 2);
  const id = `ork-override-${Math.random().toString(36).substring(2, 9)}`;
  const point = {
    id,
    name: `${g.name} mass/CG override`,
    type: 'masscomponent',
    mass: dm,
    length,
    axialOffset: xp - (host ? host.axialStart : 0) - length / 2,
    materialId: 'cardboard',
  } as RocketComponent;
  const at = host ? components.findIndex((c) => c.id === host.id) + 1 : components.findIndex((c) => c.type === 'bodytube');
  components.splice(at < 0 ? components.length : at, 0, point);
  (losses.overrides ??= []).push({ name: g.name, addedMassKg: dm, atM: xp, targetMassKg: target, targetCgM: xTarget });
}

function orderedNodeToLegacy(entry: Record<string, unknown>): { tag: string; plain: Record<string, unknown> } {
  const tag = Object.keys(entry).find((k) => k !== ATTR_GROUP_KEY) ?? '';
  const plain: Record<string, unknown> = {};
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
        Object.assign(plain, (v ?? {}) as Record<string, unknown>);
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
  'innertube', 'tubecoupler', 'centeringring', 'bulkhead', 'engineblock', 'shockcord', 'streamer']);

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
    const num = (v: string | undefined) => (v === undefined ? undefined : Number(v));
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
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(data);
  } catch (err) {
    throw new InvalidOrkFileError(`Archive extraction failed: ${(err as Error).message}`);
  }

  // Find rocket.ork XML entry
  const xmlEntry = zip.file('rocket.ork') || Object.values(zip.files).find((f) => f.name.endsWith('.ork') || f.name.endsWith('.xml'));
  if (!xmlEntry) {
    throw new InvalidOrkFileError('No rocket.ork XML file found inside archive');
  }

  const xmlText = await xmlEntry.async('string');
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

  const rocketName = (rocketNode.name as string) || 'Imported Rocket';
  if (rocketNode.overridemass !== undefined || rocketNode.overridecg !== undefined) {
    throw new InvalidOrkFileError(`Unsupported mass/CG override on '${rocketName}'; import refused rather than changing the mass properties.`);
  }
  const components: RocketComponent[] = [];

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
      const name = (sub.name as string) || key;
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
      const ownCg = sub.overridecg !== undefined && groupCg === undefined ? parseNum(sub.overridecg) : undefined;
      const groupStart = components.length;
      let childrenDone = false;

      if (key === 'nosecone') {
        const length = parseNum(sub.length, 0.15);
        const aftRadius = nextRadius().aft;
        const thickness = parseNum(sub.thickness, 0.002);
        const shape = mapNoseconeShape(sub.shape as string);

        const nose: NoseconeComponent = {
          id,
          name: name || 'Nose Cone',
          type: 'nosecone',
          shape,
          length,
          baseDiameter: aftRadius * 2,
          wallThickness: thickness,
          isHollow: thickness > 0,
          materialId: resolveMaterialId(sub, 'cardboard'),
          massOverride: sub.overridemass !== undefined ? parseNum(sub.overridemass) : undefined,
        };
        components.push(nose); stageOf[nose.id] = Math.max(0, currentStage);
        const noseFront = chainX;
        chainX += length;
        // Parts inside the nose cone (OpenRocket allows them) are seated from the nose itself.
        if (sub.subcomponents && typeof sub.subcomponents === 'object') {
          const ctx: OrkParent = { length, outerDiameter: aftRadius * 2, innerDiameter: Math.max(0, 2 * (aftRadius - thickness)), frontAbs: noseFront, base: noseFront - hostFront, pendingRings: [] };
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
          const t = parseNum(sub.aftshoulderthickness, thickness);
          pendingShoulder = {
            id: `${id}-shoulder`, name: `${nose.name} shoulder`, type: 'internal', part: 'tubecoupler',
            length: shoulderLen, outerDiameter: 2 * shoulderR, innerDiameter: Math.max(0, 2 * (shoulderR - t)),
            axialOffset: 0, materialId: nose.materialId,
          };
          if (String(sub.aftshouldercapped ?? '').toLowerCase() === 'true') {
            losses.defaulted.push(`Nose shoulder cap on “${nose.name}” is not modelled; the open shoulder's mass is counted.`);
          }
        }
      } else if (key === 'bodytube') {
        const length = parseNum(sub.length, 0.4);
        const radius = nextRadius().aft;
        const thickness = parseNum(sub.thickness, 0.0015);

        const tube: BodyTubeComponent = {
          id,
          name: name || 'Body Tube',
          type: 'bodytube',
          length,
          outerDiameter: radius * 2,
          innerDiameter: Math.max(0, (radius - thickness) * 2),
          materialId: resolveMaterialId(sub, 'cardboard'),
          massOverride: sub.overridemass !== undefined ? parseNum(sub.overridemass) : undefined,
        };
        components.push(tube); stageOf[tube.id] = Math.max(0, currentStage);
        if (pendingShoulder) {
          components.push(pendingShoulder); stageOf[pendingShoulder.id] = Math.max(0, currentStage);
          pendingShoulder = undefined;
        }
        const tubeFront = chainX;
        hostFront = tubeFront;
        chainX += length;

        if (sub.subcomponents) {
          const ctx: OrkParent = { length, outerDiameter: radius * 2, innerDiameter: tube.innerDiameter, frontAbs: tubeFront, base: 0, pendingRings: [] };
          traverseSubcomponents(sub.subcomponents, ctx);
          resolvePendingRings(ctx);
        }
        childrenDone = true; // Already traversed children
      } else if (key === 'transition') {
        const length = parseNum(sub.length, 0.05);
        const r = nextRadius();
        const foreRadius = r.fore;
        const aftRadius = r.aft;
        const thickness = parseNum(sub.thickness, 0.0015);

        const transition: TransitionComponent = {
          id,
          name: name || 'Transition',
          type: 'transition',
          length,
          foreDiameter: foreRadius * 2,
          aftDiameter: aftRadius * 2,
          wallThickness: thickness,
          isHollow: thickness > 0,
          materialId: resolveMaterialId(sub, 'cardboard'),
          massOverride: sub.overridemass !== undefined ? parseNum(sub.overridemass) : undefined,
        };
        components.push(transition); stageOf[transition.id] = Math.max(0, currentStage);
        const transitionFront = chainX;
        chainX += length;
        if (sub.subcomponents && typeof sub.subcomponents === 'object') {
          const rMin = Math.min(foreRadius, aftRadius);
          const ctx: OrkParent = { length, outerDiameter: 2 * rMin, innerDiameter: Math.max(0, 2 * (rMin - thickness)), frontAbs: transitionFront, base: transitionFront - hostFront, pendingRings: [] };
          traverseSubcomponents(sub.subcomponents, ctx);
          resolvePendingRings(ctx);
          childrenDone = true;
        }
      } else if (key === 'trapezoidfinset') {
        const finCount = Math.round(parseNum(sub.fincount, 3));
        const rootChord = parseNum(sub.rootchord, 0.08);
        const tipChord = parseNum(sub.tipchord, 0.03);
        const span = parseNum(sub.height, 0.06);
        const sweepLength = parseNum(sub.sweeplength, 0.02);
        const thickness = parseNum(sub.thickness, 0.002);
        const crossSection = mapFinCrossSection(sub.crosssection as string);

        // Position inside body tube (offset from the tube's front; the
        // exporter records it explicitly so round-trips keep the design
        // seat. Third-party files without the element default to the
        // aft seat (parent length - root chord), as before.
        const axialOffset = finSeatOffset(sub, parentBodyTube, rootChord, name);

        const fins: TrapezoidFinSetComponent = {
          id,
          name: name || 'Trapezoidal Fins',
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
        components.push(fins); stageOf[fins.id] = Math.max(0, currentStage);
      } else if (key === 'ellipticalfinset') {
        const finCount = Math.round(parseNum(sub.fincount, 3));
        const rootChord = parseNum(sub.rootchord, 0.08);
        const span = parseNum(sub.height, 0.06);
        const thickness = parseNum(sub.thickness, 0.002);

        const axialOffset = finSeatOffset(sub, parentBodyTube, rootChord, name);

        const fins: EllipticalFinSetComponent = {
          id,
          name: name || 'Elliptical Fins',
          type: 'ellipticalfinset',
          finCount,
          rootChord,
          span,
          thickness,
          axialOffset,
          materialId: resolveMaterialId(sub, 'balsa'),
          massOverride: sub.overridemass !== undefined ? parseNum(sub.overridemass) : undefined,
        };
        components.push(fins); stageOf[fins.id] = Math.max(0, currentStage);
      } else if (key === 'freeformfinset') {
        if (parseNum(sub.cant, 0) !== 0) {
          throw new InvalidOrkFileError(`Fin set '${name}' is canted; import refused rather than flying it uncanted.`);
        }
        if (parseNum(sub.filletradius, 0) !== 0) {
          throw new InvalidOrkFileError(`Fin set '${name}' has root fillets; import refused rather than dropping their mass.`);
        }
        const points = parseFinPoints(sub.finpoints, name);
        let rootChord: number;
        try {
          rootChord = analyzeFreeformPlanform(points).rootChord;
        } catch (err) {
          throw new InvalidOrkFileError(`Freeform fin set '${name}' cannot be imported: ${(err as Error).message.replace(/^vehicle geometry: freeform fin /, '')}`);
        }
        const fins: FreeformFinSetComponent = {
          id,
          name: name || 'Freeform Fins',
          type: 'freeformfinset',
          finCount: Math.round(parseNum(sub.fincount, 3)),
          points,
          thickness: parseNum(sub.thickness, 0.002),
          crossSection: mapFinCrossSection(sub.crosssection as string),
          axialOffset: finSeatOffset(sub, parentBodyTube, rootChord, name),
          materialId: resolveMaterialId(sub, 'balsa'),
          massOverride: sub.overridemass !== undefined ? parseNum(sub.overridemass) : undefined,
        };
        components.push(fins); stageOf[fins.id] = Math.max(0, currentStage);
      } else if (key === 'parachute') {
        const diameter = parseNum(sub.diameter, 0.3);
        const cd = parseNum(sub.cd, 0.8);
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
          cd,
          mass,
          axialOffset: seatOffset(sub, parentBodyTube, parseNum(sub.length, 0.05), name, 'Parachute', 0.05, losses),
          materialId: resolveMaterialId(sub, 'cardboard'),
        };
        // OpenRocket's deploy event decides the role (coverage-10pct R13): without
        // it the list-order rule made the first chute the drogue even when the
        // file deploys it at a set altitude (a main).
        const deployEvent = String(sub.deployevent ?? '').trim().toLowerCase();
        if (deployEvent === 'apogee') parachute.deployRole = 'drogue';
        else if (deployEvent === 'altitude') {
          parachute.deployRole = 'main';
          const alt = parseNum(sub.deployaltitude, NaN);
          if (Number.isFinite(alt)) losses.defaulted.push(`Parachute “${parachute.name}” deploys at ${alt} m in the file; Astraea opens the main at the flight's main-deployment altitude setting.`);
        }
        components.push(parachute); stageOf[parachute.id] = Math.max(0, currentStage);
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
        if (part === 'shockcord' || part === 'streamer') {
          // Line (kg/m) or surface (kg/m²) density from the file, times cord length or strip area.
          const density = fileDensity(sub);
          const size = part === 'shockcord' ? parseNum(sub.cordlength, Number.NaN) : parseNum(sub.striplength, Number.NaN) * parseNum(sub.stripwidth, Number.NaN);
          const m = sub.overridemass !== undefined ? parseNum(sub.overridemass) : (density !== undefined && Number.isFinite(size) ? density * size : Number.NaN);
          if (!(m > 0)) {
            throw new InvalidOrkFileError(`${INTERNAL_PART_LABELS[part]} '${name}' has no usable mass (needs a material density and ${part === 'shockcord' ? 'cord length' : 'strip size'}); import refused rather than dropping its mass.`);
          }
          internal.mass = m;
          if (part === 'streamer') {
            internal.stripLengthM = parseNum(sub.striplength, 0) || undefined;
            internal.stripWidthM = parseNum(sub.stripwidth, 0) || undefined;
          }
        } else {
          internal.outerDiameter = od;
          internal.innerDiameter = Math.min(idia ?? 0, od * 0.999);
          if (sub.overridemass !== undefined) internal.massOverride = parseNum(sub.overridemass);
          else {
            // Keep the file's mass when its material is not one Astraea knows within 5 %.
            const density = fileDensity(sub);
            const known = STANDARD_MATERIALS[internal.materialId]?.density;
            if (density !== undefined && known !== undefined && Math.abs(known - density) / density > 0.05) {
              internal.massOverride = density * Math.PI / 4 * (od * od - internal.innerDiameter * internal.innerDiameter) * length;
              losses.defaulted.push(`${INTERNAL_PART_LABELS[part]} “${internal.name}”: material density ${density} kg/m³ is not in Astraea's catalog; its file mass (${(internal.massOverride * 1000).toFixed(1)} g) is kept as a mass override.`);
            }
          }
          if (autoBore) {
            const density = fileDensity(sub);
            const known = STANDARD_MATERIALS[internal.materialId]?.density;
            parentBodyTube.pendingRings ??= [];
            parentBodyTube.pendingRings.push({ c: internal, density: internal.massOverride !== undefined && sub.overridemass === undefined && density !== undefined && known !== undefined && Math.abs(known - density) / density > 0.05 ? density : undefined });
          }
          if (part === 'innertube') {
            if (sub.motormount !== undefined) internal.isMotorMount = true;
            parentBodyTube.innerTubeOd = Math.max(parentBodyTube.innerTubeOd ?? 0, od);
          }
        }
        components.push(internal); stageOf[internal.id] = Math.max(0, currentStage);
        if (sub.subcomponents && typeof sub.subcomponents === 'object' && part === 'innertube') {
          // Parts nested in an inner tube are seated relative to it.
          const inner: OrkParent = {
            length,
            outerDiameter: od,
            innerDiameter: internal.innerDiameter ?? 0,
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
      if (!childrenDone && sub.subcomponents && typeof sub.subcomponents === 'object') {
        if (key === 'podset' || key === 'parallelstage') {
          // A side assembly does not advance the main airframe's stations.
          const savedX = chainX, savedHost = hostFront;
          traverseSubcomponents(sub.subcomponents, undefined);
          chainX = savedX; hostFront = savedHost;
        } else {
          traverseSubcomponents(sub.subcomponents, parentBodyTube);
        }
      }

      if (ownCg !== undefined && components.length > groupStart && !isAssembly) {
        components[groupStart] = { ...components[groupStart], cgOverride: ownCg } as RocketComponent;
      }
      if (groupMass !== undefined || groupCg !== undefined) {
        groupOverrides.push({ name, ids: components.slice(groupStart).map((c) => c.id), massKg: groupMass, cgM: groupCg, subcomponentMass: sub.overridesubcomponentsmass === true || isAssembly, stage: currentStage });
      }
    }
  }
  const groupOverrides: { name: string; ids: string[]; massKg?: number; cgM?: number; subcomponentMass: boolean; stage: number }[] = [];

  // Start traversal from stage or rocket root
  if (rocketParts) {
    traverseSubcomponents(rocketParts);
  }

  if (components.length === 0) {
    throw new InvalidOrkFileError('No recognizable rocket components found in file');
  }
  // Innermost groups were pushed first, so applying in push order lets an
  // outer override see the inner correction mass among its members.
  for (const g of groupOverrides) {
    const known = new Set(components.map((c) => c.id));
    applyGroupOverride(components, g, losses);
    for (const c of components) if (!known.has(c.id)) stageOf[c.id] = g.stage;
  }
  for (const c of components) if (stageOf[c.id] === undefined) stageOf[c.id] = Math.max(0, currentStage);

  return {
    vehicle: {
      id: `vehicle-${Date.now()}`,
      name: rocketName,
      version: '1.0',
      author: (rocketNode.designer as string) || 'OpenRocket Import',
      notes: 'Imported from OpenRocket (.ork)',
      components,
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
  return String(value).replace(/[&<>]/g, (c) => (c === '&' ? '&amp;' : c === '<' ? '&lt;' : '&gt;'));
}

function escXmlAttr(value: unknown): string {
  return escXmlText(value).replace(/"/g, '&quot;');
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

/**
 * Exports a RocketVehicle to an OpenRocket (.ork) ZIP archive containing rocket.ork XML
 */
export async function exportToOrk(vehicle: RocketVehicle): Promise<Uint8Array> {
  const isFin = (part: RocketComponent) => part.type === 'trapezoidfinset' || part.type === 'ellipticalfinset' || part.type === 'freeformfinset';
  const finIndex = vehicle.components.findIndex(isFin);
  if (finIndex >= 0) {
    const later = vehicle.components.slice(finIndex + 1);
    if (later.some(isFin)) {
      throw new Error('OpenRocket export refuses multiple fin sets; use an Astraea project to preserve all geometry.');
    }
    if (!vehicle.components.slice(0, finIndex).some((part) => part.type === 'bodytube') || later.some((part) => part.type === 'bodytube')) {
      throw new Error('OpenRocket export requires the fin set after the last body tube; refusing to change its attachment.');
    }
  }
  const zip = new JSZip();

  // Every kind the importer understands is exported (F2: silently dropped
  // transitions/parachutes/mass parts drifted length and mass on re-import).
  // Serialization is a SINGLE ORDERED PASS over vehicle.components so the
  // .ork document order matches the axial chain — order fixes CG/CP/margin
  // drift on re-import, which type-grouped serialization caused. As before,
  // one fin set is written under the last body tube; unsupported counts or
  // attachment order are refused above rather than changing the geometry.
  const finSet = vehicle.components.find(isFin) as TrapezoidFinSetComponent | EllipticalFinSetComponent | FreeformFinSetComponent | undefined;

  type ElementSpec = { tag: string; kids: string[]; inner?: string[] };
  const specs: ElementSpec[] = [];
  let finHost: ElementSpec | null = null;
  // OpenRocket only accepts parachutes and mass parts inside a body tube; Astraea
  // places them from the start of the body tube before them, which is exactly
  // OpenRocket's top-referenced offset inside that tube.
  let innerHost: ElementSpec | null = null;
  const placeInner = (spec: ElementSpec, name: string): void => {
    if (!innerHost) throw new Error(`OpenRocket export refuses '${name}' ahead of the nose cone and first body tube; OpenRocket keeps internal parts inside a component.`);
    (innerHost.inner ??= []).push(el(spec.tag, undefined, spec.kids.map((k) => '  ' + k), 7));
  };

  for (const comp of vehicle.components) {
    if (comp.type === 'nosecone') {
      const kids = [
        textEl('name', comp.name, 6),
        textEl('shape', comp.shape.toUpperCase(), 6),
        textEl('length', comp.length, 6),
        textEl('aftradius', comp.baseDiameter / 2, 6),
        textEl('thickness', comp.wallThickness, 6),
      ];
      if (comp.massOverride !== undefined) kids.push(textEl('overridemass', comp.massOverride, 6));
      const mat = materialXml(comp.materialId, 6);
      if (mat) kids.push(mat);
      const noseSpec: ElementSpec = { tag: 'nosecone', kids };
      specs.push(noseSpec);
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
      const mat = materialXml(comp.materialId, 6);
      if (mat) kids.push(mat);
      if (comp.isMotorMount === true) {
        kids.push(el('motormount', undefined, [textEl('ignitionevent', 'automatic', 7), textEl('ignitiondelay', 0, 7), textEl('overhang', 0, 7)], 6));
      }
      specs.push({ tag: 'bodytube', kids });
      finHost = specs[specs.length - 1];
      innerHost = finHost;
    } else if (comp.type === 'transition') {
      const kids = [
        textEl('name', comp.name, 6),
        textEl('length', comp.length, 6),
        textEl('foreradius', comp.foreDiameter / 2, 6),
        textEl('aftradius', comp.aftDiameter / 2, 6),
        textEl('thickness', comp.wallThickness, 6),
      ];
      if (comp.massOverride !== undefined) kids.push(textEl('overridemass', comp.massOverride, 6));
      const mat = materialXml(comp.materialId, 6);
      if (mat) kids.push(mat);
      specs.push({ tag: 'transition', kids });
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
      if (roles.drogue?.id === comp.id) kids.push(textEl('deployevent', 'apogee', 6));
      else if (roles.main?.id === comp.id) kids.push(textEl('deployevent', 'altitude', 6));
      if (comp.axialOffset !== undefined) kids.push(textEl('axialoffset', comp.axialOffset, 6));
      const mat = materialXml(comp.materialId, 6);
      if (mat) kids.push(mat);
      placeInner({ tag: 'parachute', kids }, comp.name);
    } else if (comp.type === 'masscomponent') {
      const kids = [
        textEl('name', comp.name, 6),
        textEl('mass', comp.mass, 6),
        textEl('length', comp.length, 6),
      ];
      if (comp.axialOffset !== undefined) kids.push(textEl('axialoffset', comp.axialOffset, 6));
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
      kids.push(textEl('axialoffset', comp.axialOffset, 6));
      const mat = materialXml(comp.materialId, 6);
      if (mat) kids.push(mat);
      placeInner({ tag: comp.part, kids }, comp.name);
    }
    // Fin sets are deferred: the first one nests under the last body tube.
  }

  if (finSet && finHost) {
    if (finSet.type === 'freeformfinset') {
      // Validate before writing: an outline the engine refuses is not exported.
      try {
        analyzeFreeformPlanform(finSet.points);
      } catch (err) {
        throw new Error(`OpenRocket export refuses freeform fin set '${finSet.name}': ${(err as Error).message.replace(/^vehicle geometry: freeform fin /, '')}`);
      }
    }
    const finKids =
      finSet.type === 'freeformfinset'
        ? [
            textEl('name', finSet.name, 8),
            textEl('fincount', finSet.finCount, 8),
            textEl('thickness', finSet.thickness, 8),
            textEl('crosssection', finSet.crossSection.toUpperCase(), 8),
            '        <finpoints>',
            ...finSet.points.map((p) => `          <point x="${p.x}" y="${p.y}"/>`),
            '        </finpoints>',
          ]
      : finSet.type === 'trapezoidfinset'
        ? [
            textEl('name', finSet.name, 8),
            textEl('fincount', finSet.finCount, 8),
            textEl('rootchord', finSet.rootChord, 8),
            textEl('tipchord', finSet.tipChord, 8),
            textEl('height', finSet.span, 8),
            textEl('sweeplength', finSet.sweepLength, 8),
            textEl('thickness', finSet.thickness, 8),
            textEl('crosssection', finSet.crossSection.toUpperCase(), 8),
          ]
        : [
            textEl('name', finSet.name, 8),
            textEl('fincount', finSet.finCount, 8),
            textEl('rootchord', finSet.rootChord, 8),
            textEl('height', finSet.span, 8),
            textEl('thickness', finSet.thickness, 8),
          ];
    // Explicit axial seat offset (m, from the parent tube's front): the
    // importer restores it verbatim so the fin mass and aero surface do not
    // drift when the recomputed aft-seat default differs from the design.
    if (finSet.massOverride !== undefined) finKids.push(textEl('overridemass', finSet.massOverride, 8));
    if (finSet.axialOffset !== undefined) finKids.push(textEl('axialoffset', finSet.axialOffset, 8));
    const finMat = materialXml(finSet.materialId, 8);
    if (finMat) finKids.push(finMat);
    const finTag = finSet.type;
    (finHost.inner ??= []).push(el(finTag, undefined, finKids, 7));
  }
  for (const spec of specs) if (spec.inner?.length) spec.kids.push(el('subcomponents', undefined, spec.inner, 6));

  const componentXml = specs.map((s) => el(s.tag, undefined, s.kids, 5));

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
            el('stage', undefined, [
              textEl('name', 'Sustainer Stage', 4),
              el('subcomponents', undefined, componentXml, 4),
            ], 3),
          ], 2),
        ], 1),
      ],
      0
    ),
  ].join('\n');

  zip.file('rocket.ork', xmlOutput);

  return await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}
