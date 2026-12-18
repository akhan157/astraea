/**
 * Astraea RockSim (.rkt) File Adapter
 * Native XML parser for Apogee RockSim rocket design files.
 */

import { XMLParser } from 'fast-xml-parser';
import {
  RocketVehicle,
  RocketComponent,
  NoseconeComponent,
  BodyTubeComponent,
  TransitionComponent,
  TrapezoidFinSetComponent,
  FreeformFinSetComponent,
  FinPoint,
  ParachuteComponent,
  MassComponent,
  NoseconeShape,
} from '../core/types';
import { emptyImportLosses, type ImportLosses } from './importLosses';

export class InvalidRktFileError extends Error {
  constructor(message: string) {
    super(`Invalid RockSim (.rkt) file: ${message}`);
    this.name = 'InvalidRktFileError';
  }
}

/**
 * Maps RockSim ShapeCode (+ optional ShapeParameter) to Astraea NoseconeShape.
 * RockSim ShapeCode spec:
 *   0 = Conical, 1 = Ogive, 2 = Parabolic, 3 = Elliptical,
 *   4 = Power series (ShapeParameter = n in [0, 1]),
 *   5 = Parabolic series,
 *   6 = Haack series (ShapeParameter = C: 0 -> Von Kármán, >0 -> LV-Haack)
 */
function mapShapeCode(
  code: unknown,
  rawParam?: unknown,
): { shape: NoseconeShape; shapeParameter?: number } {
  const codeStr = String(code ?? '').trim();
  const lower = codeStr.toLowerCase();
  const parsedParam =
    rawParam !== undefined && rawParam !== '' && rawParam !== null
      ? parseFloat(String(rawParam))
      : undefined;
  const finiteParam = parsedParam !== undefined && Number.isFinite(parsedParam) ? parsedParam : undefined;

  if (codeStr === '0' || lower.includes('conic')) return { shape: 'conical' };
  if (codeStr === '1' || lower.includes('ogive')) return { shape: 'ogive' };
  if (codeStr === '2' || codeStr === '5' || lower.includes('parabol')) return { shape: 'parabolic' };
  if (codeStr === '3' || lower.includes('ellip')) return { shape: 'elliptical' };
  if (codeStr === '4' || lower.includes('power')) {
    const n = finiteParam !== undefined ? Math.min(1, Math.max(0, finiteParam)) : 0.5;
    return { shape: 'powerlaw', shapeParameter: n };
  }
  if (codeStr === '6' || lower.includes('haack')) {
    if (finiteParam !== undefined && finiteParam > 1e-6) {
      return { shape: 'lvhaack' };
    }
    return { shape: 'vonkarman' };
  }
  return { shape: 'ogive' };
}

function parseMm(val: unknown, fallbackMm: number = 0): number {
  if (typeof val === 'number') return val / 1000;
  if (typeof val === 'string') {
    const num = parseFloat(val);
    return Number.isFinite(num) ? num / 1000 : fallbackMm / 1000;
  }
  return fallbackMm / 1000;
}

function parseGrams(val: unknown, fallbackGrams: number = 0): number {
  if (typeof val === 'number') return val / 1000;
  if (typeof val === 'string') {
    const num = parseFloat(val);
    return Number.isFinite(num) ? num / 1000 : fallbackGrams / 1000;
  }
  return fallbackGrams / 1000;
}

/**
 * Parses a RockSim (.rkt) XML string into a normalized RocketVehicle
 */
export function parseRktString(xmlContent: string): RocketVehicle {
  return parseRktStringWithReport(xmlContent).vehicle;
}

/** RockSim stage containers, sustainer first, in the names the report uses. */
const RKT_STAGE_NAMES: Record<string, string> = {
  Stage3Parts: 'Stage 3 (sustainer)',
  Stage2Parts: 'Stage 2',
  Stage1Parts: 'Stage 1',
};

/** Parses an .rkt document and names what the import left behind (see importLosses.ts). */
export function parseRktStringWithReport(xmlContent: string): { vehicle: RocketVehicle; losses: ImportLosses } {
  const losses = emptyImportLosses();
  const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: '@_',
    textNodeName: '#text',
    preserveOrder: true,
    processEntities: { enabled: true, maxEntityCount: 64, maxTotalExpansions: 10_000 },
  });
  // Object-mode XML groups repeated tags (tube/transition/tube becomes
  // tube/tube/transition). Retain sibling order alongside the field lookup.
  const order = new WeakMap<object, Array<[string, unknown]>>();
  const entries = (node: Record<string, unknown>): Array<[string, unknown]> => order.get(node) ?? Object.entries(node);
  function fields(nodes: Array<Record<string, unknown>>): unknown {
    if (nodes.length === 0) return '';
    if (nodes.length === 1 && '#text' in nodes[0]) return nodes[0]['#text'];
    const result: Record<string, unknown> = Object.create(null);
    const siblings: Array<[string, unknown]> = [];
    for (const node of nodes) {
      // Canonical subset fields are child elements. Do not silently discard
      // recognized override attributes while constructing that field view.
      const attributes = node[':@'] as Record<string, unknown> | undefined;
      if (attributes && ['@_KnownMass', '@_KnownCG', '@_UseKnownMass', '@_UseKnownCG'].some((key) => key in attributes)) {
        throw new InvalidRktFileError('Unsupported mass/CG override attributes; only child-element metadata with explicit false/0 flags is supported.');
      }
      for (const [key, children] of Object.entries(node)) {
        if (key === ':@' || key === '#text') continue;
        const value = fields(children as Array<Record<string, unknown>>);
        siblings.push([key, value]);
        if (Object.prototype.hasOwnProperty.call(result, key)) {
          const previous = result[key];
          result[key] = Array.isArray(previous) ? [...previous, value] : [previous, value];
        } else result[key] = value;
      }
    }
    order.set(result, siblings);
    return result;
  }

  let parsed: Record<string, unknown>;
  try {
    parsed = fields(parser.parse(xmlContent)) as Record<string, unknown>;
  } catch (err) {
    if (err instanceof InvalidRktFileError) throw err;
    throw new InvalidRktFileError(`XML parsing failed: ${(err as Error).message}`);
  }

  const root = (parsed.RockSimDocument || parsed) as Record<string, unknown>;
  const designInfo = (root.DesignInformation || {}) as Record<string, unknown>;
  const rocketDesign = (designInfo.RocketDesign || {}) as Record<string, unknown>;

  const vehicleName = (rocketDesign.Name as string) || (rocketDesign.RocketName as string) || 'RockSim Vehicle';

  // RockSim XML mass/CG override semantics (grams for KnownMass, mm for KnownCG):
  // - <RocketDesign> uses <UseKnownMass> (0/1) and optional <UseKnownCG> (0/1).
  // - Individual components carry <KnownMass>, <KnownCG>, and a single <UseKnownCG>
  //   flag (0/1) that enables/disables the measured override (and optionally <UseKnownMass>).
  // - Invalid/non-boolean flags, negative values, or ambiguous Known* without any
  //   governing flag fail closed so malformed files are never silently guessed.
  function parseBoolFlag(value: unknown, field: string, scope: string): boolean | undefined {
    if (value === undefined) return undefined;
    if (value === false || value === 0 || value === '0' || value === 'false') return false;
    if (value === true || value === 1 || value === '1' || value === 'true') return true;
    throw new InvalidRktFileError(`Unsupported mass/CG override flag ${field} on '${scope}' (got '${String(value)}').`);
  }

  function parseFiniteNumber(value: unknown, field: string, scope: string, allowNegative: boolean): number | undefined {
    if (value === undefined) return undefined;
    if (value === '' || value === null || typeof value === 'object') {
      throw new InvalidRktFileError(`Unsupported mass/CG override value ${field} on '${scope}'.`);
    }
    const n = typeof value === 'number' ? value : parseFloat(String(value));
    if (!Number.isFinite(n) || (!allowNegative && n < 0)) {
      throw new InvalidRktFileError(`Unsupported mass/CG override value ${field} on '${scope}' (got '${String(value)}').`);
    }
    return n;
  }

  function readOverride(
    node: Record<string, unknown>,
    scope: string,
    isRoot: boolean,
  ): { massKg?: number; cgM?: number } {
    const useMass = parseBoolFlag(node.UseKnownMass, 'UseKnownMass', scope);
    const useCg = parseBoolFlag(node.UseKnownCG, 'UseKnownCG', scope);
    const knownMassG = parseFiniteNumber(node.KnownMass, 'KnownMass', scope, false);
    const knownCgMm = parseFiniteNumber(node.KnownCG, 'KnownCG', scope, true);

    if (useMass === undefined && useCg === undefined && (knownMassG !== undefined || knownCgMm !== undefined)) {
      throw new InvalidRktFileError(`Unsupported mass/CG override on '${scope}'; KnownMass/KnownCG present without UseKnownMass/UseKnownCG flag.`);
    }
    // On RocketDesign root, <KnownCG> requires an explicit <UseKnownCG> flag when present without <UseKnownMass> active.
    if (isRoot && knownCgMm !== undefined && useCg === undefined && useMass !== true) {
      throw new InvalidRktFileError(`Unsupported mass/CG override on '${scope}'; KnownCG present without UseKnownCG flag.`);
    }
    // On components, RockSim controls both KnownMass and KnownCG via UseKnownCG (or UseKnownMass if present).
    const massActive = useMass === true || (!isRoot && useMass === undefined && useCg === true);
    const cgActive = useCg === true;
    const massKg = massActive && knownMassG !== undefined && knownMassG > 0 ? knownMassG / 1000 : undefined;
    const cgM = cgActive && knownCgMm !== undefined && knownCgMm > 0 ? knownCgMm / 1000 : undefined;
    return { massKg, cgM };
  }

  const rootOverride = readOverride(rocketDesign, vehicleName, true);
  if (rootOverride.massKg !== undefined || rootOverride.cgM !== undefined) {
    losses.overrides = losses.overrides ?? [];
    losses.overrides.push({
      name: vehicleName,
      ...(rootOverride.massKg !== undefined ? { targetMassKg: rootOverride.massKg } : {}),
      ...(rootOverride.cgM !== undefined ? { targetCgM: rootOverride.cgM } : {}),
    });
    losses.defaulted.push(
      `Rocket-level RockSim KnownMass/KnownCG override on “${vehicleName}” was recorded for review; component geometry masses are preserved.`,
    );
  }
  const components: RocketComponent[] = [];

  // Stages can be Stage3Parts (sustainer), Stage2Parts (booster), Stage1Parts
  const stageKeys = Object.keys(rocketDesign).filter((k) => k.startsWith('Stage') && k.endsWith('Parts'));
  const targetStages = stageKeys.length > 0 ? stageKeys : ['Stage3Parts'];

  for (const stageKey of targetStages) {
    const stage = rocketDesign[stageKey];
    if (!stage || typeof stage !== 'object') continue;
    losses.mergedStages.push(RKT_STAGE_NAMES[stageKey] ?? stageKey);
    traverseStage(stage as Record<string, unknown>);
  }

  function traverseStage(stageObj: Record<string, unknown>) {
    let lastTubeLen = 0.4;

    for (const [key, val] of entries(stageObj)) {
      const items = Array.isArray(val) ? val : [val];

      for (const item of items) {
        if (!item || typeof item !== 'object') continue;
        const part = item as Record<string, unknown>;
        const partName = (part.PartName as string) || (part.Name as string) || key;
        const id = `rkt-${key.toLowerCase()}-${Math.random().toString(36).substring(2, 9)}`;

        if (key.toLowerCase() === 'nosecone') {
          const length = parseMm(part.Len, 150);
          const aftDia = parseMm(part.AftDia, 40);
          const thickness = parseMm(part.WallThickness, 2);
          if (!(length > 0) || !(aftDia > 0)) {
            losses.skippedParts.push({ kind: 'phantom-nosecone', name: partName });
            continue;
          }
          const radius = aftDia / 2;
          const isHollow = thickness > 0 && thickness < radius && length - thickness > 0;
          const mapped = mapShapeCode(part.ShapeCode, part.ShapeParameter);
          const ov = readOverride(part, partName, false);
          if (ov.massKg !== undefined || ov.cgM !== undefined) {
            losses.overrides = losses.overrides ?? [];
            losses.overrides.push({ name: partName, ...(ov.massKg !== undefined ? { targetMassKg: ov.massKg } : {}), ...(ov.cgM !== undefined ? { targetCgM: ov.cgM } : {}) });
          }

          const nose: NoseconeComponent = {
            id,
            name: partName,
            type: 'nosecone',
            shape: mapped.shape,
            length,
            baseDiameter: aftDia,
            wallThickness: isHollow ? thickness : 0,
            isHollow,
            materialId: 'pla_3dprint',
            ...(ov.massKg !== undefined ? { massOverride: ov.massKg } : {}),
            ...(ov.cgM !== undefined && ov.cgM <= length ? { cgOverride: ov.cgM } : {}),
            ...(mapped.shapeParameter !== undefined ? { shapeParameter: mapped.shapeParameter } : {}),
          };
          components.push(nose);
        } else if (key.toLowerCase() === 'bodytube') {
          const length = parseMm(part.Len, 400);
          const od = parseMm(part.OD, 40);
          const rawId = parseMm(part.ID, 38);
          const ov = readOverride(part, partName, false);
          if (!(length > 0) || !(od > 0)) {
            losses.skippedParts.push({ kind: 'phantom-bodytube', name: partName });
            if (part.AttachedParts && typeof part.AttachedParts === 'object') {
              traverseAttached(part.AttachedParts as Record<string, unknown>, lastTubeLen, true);
            }
            continue;
          }
          const idDia = rawId >= 0 && rawId < od ? rawId : Math.max(0, od - Math.min(0.002, od * 0.1));
          lastTubeLen = length;
          if (ov.massKg !== undefined || ov.cgM !== undefined) {
            losses.overrides = losses.overrides ?? [];
            losses.overrides.push({ name: partName, ...(ov.massKg !== undefined ? { targetMassKg: ov.massKg } : {}), ...(ov.cgM !== undefined ? { targetCgM: ov.cgM } : {}) });
          }

          const tube: BodyTubeComponent = {
            id,
            name: partName,
            type: 'bodytube',
            length,
            outerDiameter: od,
            innerDiameter: idDia,
            materialId: 'cardboard',
            ...(ov.massKg !== undefined ? { massOverride: ov.massKg } : {}),
            ...(ov.cgM !== undefined && ov.cgM <= length ? { cgOverride: ov.cgM } : {}),
          };
          // Motor mount: child <MotorMount> carries the seated motor reference
          // written by rktExport. Absent in legacy files -> unflagged mount.
          // An empty <MotorMount/> parses to "" (fast-xml-parser empty-node
          // value); that is still a present mount, so presence is the test.
          if (part.MotorMount !== undefined) {
            const mount = typeof part.MotorMount === 'object' && part.MotorMount
              ? (part.MotorMount as Record<string, unknown>)
              : {};
            tube.isMotorMount = true;
            if (mount.Motor !== undefined && mount.Motor !== '') {
              tube.assignedMotorId = String(mount.Motor);
              losses.fileMotors.push(String(mount.Motor));
            }
          }
          components.push(tube);

          // Check for sub-parts attached to body tube
          if (part.AttachedParts && typeof part.AttachedParts === 'object') {
            traverseAttached(part.AttachedParts as Record<string, unknown>, lastTubeLen, true);
          } else {
            // Direct child tags: the tube's own fields sit beside its parts
            // here, so an unrecognised child is not reported as a dropped part.
            traverseAttached(part, lastTubeLen, false);
          }
        } else if (key.toLowerCase() === 'transition') {
          const length = parseMm(part.Len, 80);
          const foreDia = parseMm(part.ForeDia, 40);
          const aftDia = parseMm(part.AftDia, 30);
          const thickness = parseMm(part.WallThickness, 2);
          if (!(length > 0) || !(Math.max(foreDia, aftDia) > 0)) {
            losses.skippedParts.push({ kind: 'phantom-transition', name: partName });
            continue;
          }
          const isHollow = thickness > 0 && thickness < Math.max(foreDia, aftDia) / 2;
          const ov = readOverride(part, partName, false);
          if (ov.massKg !== undefined || ov.cgM !== undefined) {
            losses.overrides = losses.overrides ?? [];
            losses.overrides.push({ name: partName, ...(ov.massKg !== undefined ? { targetMassKg: ov.massKg } : {}), ...(ov.cgM !== undefined ? { targetCgM: ov.cgM } : {}) });
          }

          const trans: TransitionComponent = {
            id,
            name: partName,
            type: 'transition',
            length,
            foreDiameter: foreDia,
            aftDiameter: aftDia,
            wallThickness: isHollow ? thickness : 0,
            isHollow,
            materialId: 'cardboard',
            ...(ov.massKg !== undefined ? { massOverride: ov.massKg } : {}),
            ...(ov.cgM !== undefined && ov.cgM <= length ? { cgOverride: ov.cgM } : {}),
          };
          components.push(trans);
        } else {
          losses.skippedParts.push({ kind: key, name: partName });
        }
      }
    }
  }

  function traverseAttached(attachedObj: Record<string, unknown>, parentTubeLength: number, reportSkipped: boolean) {
    for (const [subKey, subVal] of entries(attachedObj)) {
      const subItems = Array.isArray(subVal) ? subVal : [subVal];

      for (const item of subItems) {
        if (!item || typeof item !== 'object') continue;
        const subPart = item as Record<string, unknown>;
        const subName = (subPart.PartName as string) || (subPart.Name as string) || subKey;
        const subId = `rkt-${subKey.toLowerCase()}-${Math.random().toString(36).substring(2, 9)}`;

        if (subKey.toLowerCase().includes('finset')) {
          const ov = readOverride(subPart, subName, false);
          const finCount = Math.max(1, Math.min(24, Math.round(parseFloat(String(subPart.FinCount || 3)) || 3)));
          const rootChord = parseMm(subPart.RootChord, 80);
          const tipChord = parseMm(subPart.TipChord, 30);
          const span = parseMm(subPart.SemiSpan, 60);
          const sweep = parseMm(subPart.SweepDistance, 30);
          const thickness = parseMm(subPart.Thickness, 3);
          if (!(rootChord > 0) || !(span > 0)) {
            losses.skippedParts.push({ kind: subKey, name: subName });
            continue;
          }
          if (ov.massKg !== undefined) {
            losses.overrides = losses.overrides ?? [];
            losses.overrides.push({ name: subName, targetMassKg: ov.massKg });
          }

          const tip = Math.max(0, tipChord);
          const safeThick = thickness > 0 ? thickness : 0.002;
          const axialOffset = Math.max(0, parentTubeLength - rootChord);
          if (sweep < 0) {
            const pts: FinPoint[] = tip > 1e-6
              ? [{ x: 0, y: 0 }, { x: sweep, y: span }, { x: sweep + tip, y: span }, { x: rootChord, y: 0 }]
              : [{ x: 0, y: 0 }, { x: sweep, y: span }, { x: rootChord, y: 0 }];
            const fins: FreeformFinSetComponent = {
              id: subId,
              name: subName,
              type: 'freeformfinset',
              finCount,
              points: pts,
              thickness: safeThick,
              crossSection: 'rounded',
              axialOffset,
              materialId: 'plywood',
              ...(ov.massKg !== undefined ? { massOverride: ov.massKg } : {}),
            };
            components.push(fins);
          } else {
            const fins: TrapezoidFinSetComponent = {
              id: subId,
              name: subName,
              type: 'trapezoidfinset',
              finCount,
              rootChord,
              tipChord: tip,
              span,
              sweepLength: sweep,
              thickness: safeThick,
              crossSection: 'rounded',
              axialOffset,
              materialId: 'plywood',
              ...(ov.massKg !== undefined ? { massOverride: ov.massKg } : {}),
            };
            components.push(fins);
          }
        } else if (subKey.toLowerCase() === 'parachute') {
          const ov = readOverride(subPart, subName, false);
          const dia = parseMm(subPart.Dia, 300);
          const cd = parseFloat(String(subPart.Cd || 0.8)) || 0.8;
          const rawMass = parseGrams(subPart.Weight, 0);
          const mass = ov.massKg ?? (rawMass > 0 ? rawMass : 0.025);
          if (!(dia > 0)) {
            losses.skippedParts.push({ kind: subKey, name: subName });
            continue;
          }

          const chute: ParachuteComponent = {
            id: subId,
            name: subName,
            type: 'parachute',
            diameter: dia,
            cd: cd > 0 ? cd : 0.8,
            mass,
            axialOffset: 0.05,
            materialId: 'cardboard',
          };
          components.push(chute);
        } else if (subKey.toLowerCase() === 'massobject') {
          const ov = readOverride(subPart, subName, false);
          const rawMass = parseGrams(subPart.Mass, 0);
          const mass = ov.massKg ?? (rawMass > 0 ? rawMass : 0.05);

          const massComp: MassComponent = {
            id: subId,
            name: subName,
            type: 'masscomponent',
            mass,
            length: 0.05,
            axialOffset: 0.05,
            materialId: 'cardboard',
          };
          components.push(massComp);
        } else if (reportSkipped) {
          losses.skippedParts.push({ kind: subKey, name: subName });
        }
      }
    }
  }

  if (components.length === 0) {
    throw new InvalidRktFileError('No recognizable rocket components found in RockSim XML');
  }

  // Fixed defaults this reader applies whatever the file says, named so the
  // report can list exactly what to review.
  const kinds = new Set(components.map((c) => c.type));
  const materials = [
    kinds.has('nosecone') ? 'nose cone PLA' : null,
    kinds.has('bodytube') || kinds.has('transition') ? 'tubes and transitions cardboard' : null,
    kinds.has('trapezoidfinset') ? 'fins plywood' : null,
  ].filter((m): m is string => m !== null);
  if (materials.length > 0) losses.defaulted.push(`Materials set to defaults, not read from the file: ${materials.join(', ')}. Review mass and CG.`);
  const seats = [
    kinds.has('trapezoidfinset') ? 'fin sets at the aft end of their tube' : null,
    kinds.has('parachute') || kinds.has('masscomponent') ? 'parachutes and mass objects 50 mm behind their tube’s front' : null,
  ].filter((m): m is string => m !== null);
  if (seats.length > 0) losses.defaulted.push(`Attached-part positions set to defaults: ${seats.join('; ')}.`);

  return {
    vehicle: {
      id: `rkt-vehicle-${Date.now()}`,
      name: vehicleName,
      version: '1.0',
      author: (rocketDesign.Designer as string) || 'RockSim Import',
      notes: 'Imported from Apogee RockSim (.rkt)',
      components,
    },
    losses,
  };
}
