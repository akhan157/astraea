/**
 * Astraea Export Omission Previews (adapter matrix row 6, S7)
 *
 * Pure describers behind the InteropExportPanel download triggers for
 * RKT (exportRkt), ENG (exportToEng), KML (exportKml), STEP (exportStep),
 * and STL (exportStlBinary). Each describes, BEFORE any bytes are emitted,
 * exactly what the target format drops or refuses:
 *
 * - `refused`: inputs the exporter would throw on (fail-closed). A
 *   non-empty refusal list means `canExport` is false and the trigger must
 *   not download.
 * - `omissions`: lossy-but-exportable notes — fields the format cannot
 *   carry, so the user confirms the subset before downloading.
 *
 * The preview mirrors the exporter's own validation (RKT subset scan,
 * ENG validateMotorSpec gate, STEP/STL tessellation attempt) so the
 * preview and the download cannot disagree; the panel still surfaces
 * exporter errors fail-closed at confirm time.
 *
 * KML snapshots carry the selected native run's content identity, freshness
 * and recorded telemetry. Structure is validated again at download time.
 * Every export freezes its reviewed inputs; live views qualify independently.
 */

import type { RocketComponent, RocketVehicle } from '../core/types';
import type { MotorSpec } from '../propulsion/motorDatabase';
import { validateMotorSpec } from '../propulsion/motorDatabase';
import { analyzeFreeformPlanform } from '../aero/finPlanform';
import { tessellateVehicle } from './stepExport';
import { rktOverrideRefusals } from './rktExport';

export interface OmissionPreview {
  title: string;
  filename: string;
  /** Blockers: the exporter would throw on these. Non-empty => no download. */
  refused: string[];
  /** Lossy-but-exportable notes the user confirms before downloading. */
  omissions: string[];
  canExport: boolean;
}

export interface KmlExportInputs {
  landings: Array<{ x: number; y: number }>;
  apogeeTrack: Array<{ x: number; y: number; z: number }>;
}

/** Frozen native-run identity and telemetry for a reviewed KML export. */
export interface KmlRunSnapshot {
  /** S1 snapshot key the run was resolved under. */
  runKey: string;
  /** Freshness at review time; the export never reads a later live run. */
  freshness: 'current' | 'stale';
  telemetry: readonly unknown[];
}

/** File slug shared with the panel's existing triggers. */
export function slugify(name: string): string {
  // Keep a single portable path component and leave room for export suffixes.
  const cleaned = name.normalize('NFKC').toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}._-]+/gu, '-')
    .replace(/^[.-]+/, '');
  const slug = Array.from(cleaned).slice(0, 50).join('').replace(/[.-]+$/, '') || 'vehicle';
  // Windows reserves device names even when followed by another extension.
  return /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/.test(slug) ? '_' + slug : slug;
}

function preview(
  title: string,
  filename: string,
  refused: string[],
  omissions: string[],
): OmissionPreview {
  return { title, filename, refused, omissions, canExport: refused.length === 0 };
}

/**
 * True when an export preview note is a positive capability / unit-fidelity
 * confirmation rather than a lossy warning (so the UI shows a neutral info icon
 * instead of an orange warning triangle).
 */
export function isInformationalExportNote(note: string): boolean {
  return (
    note.startsWith('SI metre LENGTH_UNIT declared')
    || note.startsWith('Geometry is written in millimetres and masses in grams')
    || note.includes('round-trips exactly as')
    || note.startsWith('Hollow nose:')
    || note.startsWith('Shoulder diameter')
    || note.startsWith('Shoulder slips')
  );
}

/**
 * OpenRocket (.ork) archive preview mirroring `exportToOrk` refusals and omissions:
 * supports multiple fin sets and per-tube fin placement, while refusing fin sets
 * ahead of any body tube, internal parts ahead of the nose/first tube, invalid
 * freeform fin outlines, and partial/multiple measured mass overrides; discloses
 * stage flattening and secant-ogive tag caveats.
 */
export function describeOrkPreview(vehicle: RocketVehicle): OmissionPreview {
  const refused: string[] = [];
  const omissions: string[] = [];
  const isFin = (part: RocketComponent) =>
    part.type === 'trapezoidfinset' || part.type === 'ellipticalfinset' || part.type === 'freeformfinset';

  let hasInnerHost = false;
  let hasFinHost = false;
  let finHostLength = 0;
  let lastAxialWasTransition = false;
  let secantOgive = 0;
  for (const comp of vehicle.components) {
    if (comp.type === 'nosecone') {
      hasInnerHost = true;
      lastAxialWasTransition = false;
      if (comp.shape === 'secantogive') secantOgive++;
    } else if (comp.type === 'bodytube') {
      hasInnerHost = true;
      hasFinHost = true;
      finHostLength = comp.length;
      lastAxialWasTransition = false;
    } else if (comp.type === 'transition') {
      lastAxialWasTransition = true;
    } else if (isFin(comp)) {
      if (!hasFinHost) {
        refused.push(
          `OpenRocket export requires fin set '${comp.name}' after a body tube; refusing to change its attachment.`,
        );
      } else if (lastAxialWasTransition && comp.axialOffset >= finHostLength - 1e-9) {
        refused.push(
          `OpenRocket export cannot place fin set '${comp.name}' past the aft end of its host body tube across an intervening transition; refusing to reorder geometry.`,
        );
      } else if (lastAxialWasTransition) {
        omissions.push(
          `Fin set “${comp.name}” sits after a transition in the component list; OpenRocket nests it under its preceding body tube (component order changes on re-import).`,
        );
      }
      if (comp.type === 'freeformfinset') {
        try {
          analyzeFreeformPlanform(comp.points);
        } catch (err) {
          refused.push(
            `OpenRocket export refuses freeform fin set '${comp.name}': ${(err as Error).message.replace(/^vehicle geometry: freeform fin /, '')}`,
          );
        }
      }
    } else if (comp.type === 'parachute' || comp.type === 'masscomponent' || comp.type === 'internal') {
      if (!hasInnerHost) {
        refused.push(
          `OpenRocket export refuses '${comp.name}' ahead of the nose cone and first body tube; OpenRocket keeps internal parts inside a component.`,
        );
      }
    }
  }

  if (vehicle.measuredMass && vehicle.measuredMass.length > 0) {
    const allIds = new Set(vehicle.components.map((c) => c.id));
    const single = vehicle.measuredMass.length === 1 ? vehicle.measuredMass[0] : undefined;
    const isWhole = single !== undefined && (
      !single.componentIds || single.componentIds.length === 0
      || (single.componentIds.length === allIds.size && single.componentIds.every((id) => allIds.has(id)))
    );
    if (!isWhole || !single) {
      refused.push('OpenRocket export supports one whole-vehicle measured mass/CG override; use an Astraea project to preserve per-group overrides.');
    }
  }

  if (vehicle.staging && vehicle.staging.stages.length > 1) {
    omissions.push(
      `Multi-stage design (${vehicle.staging.stages.length} stages) is flattened into a single Sustainer Stage — stage separation, ignition delays, and booster motor are not serialized.`,
    );
  }
  if (secantOgive > 0) {
    omissions.push(
      `${secantOgive} secant ogive nosecone${secantOgive === 1 ? '' : 's'} export with a custom SECANT OGIVE shape tag and radius ratio; OpenRocket may fall back to standard ogive if unrecognized.`,
    );
  }
  if (vehicle.components.some(c => c.type === 'parachute')) {
    omissions.push('Parachute mass is included. Fabric material is omitted because the programs use different density units.');
  }
  omissions.push('Part IDs and display colors can change on import. Attached parts may appear in a different order.');
  omissions.push('Launch-site weather, flight options, and saved runs are not carried in .ork; save an Astraea project to keep full simulation state.');

  return preview('OpenRocket (.ork)', `${slugify(vehicle.name)}.ork`, refused, omissions);
}

/**
 * 2D Blueprint drawing (.svg / .png) preview: verifies axial body presence and
 * discloses schematic nosecone and curved-transition drawing approximations.
 */
export function describeBlueprintPreview(vehicle: RocketVehicle, ext: 'svg' | 'png'): OmissionPreview {
  const title = ext === 'svg' ? 'Drawing (SVG)' : 'Drawing for printing (PNG)';
  const filename = `${slugify(vehicle.name)}.${ext}`;
  const hasAxial = vehicle.components.some(
    (c) => c.type === 'nosecone' || c.type === 'bodytube' || c.type === 'transition',
  );
  if (!hasAxial) {
    return preview(title, filename, ['Vehicle has no axial body components to draw.'], []);
  }
  const omissions: string[] = [];
  const nose = vehicle.components.find((c) => c.type === 'nosecone');
  if (nose) {
    omissions.push(
      'Schematic nosecone profile: 2D drawings render a stylized ogive curve regardless of nose shape (labels show exact length and diameter; use STEP/STL for the analytical profile).',
    );
  }
  const curvedTransitions = vehicle.components.filter(
    (c) => c.type === 'transition' && c.shape !== undefined && c.shape !== 'conical',
  );
  if (curvedTransitions.length > 0) {
    omissions.push(
      `${curvedTransitions.length} curved transition${curvedTransitions.length === 1 ? '' : 's'} drawn as straight-sided conical segments in 2D blueprint view.`,
    );
  }
  return preview(title, filename, [], omissions);
}

/**
 * RockSim subset preview: reject unsupported fin shapes and attachment layouts.
 * The importer finds fin, parachute and mass nodes nested under body tubes.
 */
export function describeRktPreview(vehicle: RocketVehicle): OmissionPreview {
  const refused: string[] = [];
  const omissions: string[] = [];
  let attachedTubeSeen = false;
  let secantOgive = 0;
  for (const comp of vehicle.components) {
    refused.push(...rktOverrideRefusals(comp));
    // Captured up front: every union member carries both, and the default
    // branch below narrows comp to never, where member access proves nothing.
    const compName: string = comp.name;
    const compKind: string = comp.type;
    switch (comp.type) {
      case 'nosecone':
        attachedTubeSeen = false;
        if (comp.shape === 'secantogive') secantOgive++;
        break;
      case 'bodytube':
        attachedTubeSeen = true;
        break;
      case 'transition':
        attachedTubeSeen = false;
        break;
      case 'trapezoidfinset':
      case 'masscomponent':
      case 'internal':
      case 'parachute':
        if (!attachedTubeSeen) {
          refused.push(
            `"${comp.name}" (${comp.type}) has no preceding body tube: ` +
              'fin sets, parachutes, and mass components attach under a tube ' +
              'in RockSim and cannot be exported standalone.',
          );
        }
        break;
      case 'freeformfinset':
        refused.push(
          `"${comp.name}" (freeformfinset) is refused: the RockSim subset has no ` +
            'free-form fin-set node, and approximating the outline as a trapezoid ' +
            'would change its mass and aerodynamics — export fails closed. ' +
            'OpenRocket (.ork), STL, STEP and SVG carry the true outline.',
        );
        break;
      case 'ellipticalfinset':
        refused.push(
          `"${comp.name}" (ellipticalfinset) is refused: RockSim has no ` +
            'elliptical fin-set node and the importer would read it back ' +
            'as a trapezoid fin set — export fails closed instead of silently lossy.',
        );
        break;
      default:
        refused.push(
          `"${compName}" carries an unsupported component type (${compKind}) ` +
            'with no RockSim representation.',
        );
        break;
    }
  }
  omissions.push('For OpenRocket, use the .ork export. OpenRocket 24.12 rejected this RockSim subset in compatibility testing.');
  omissions.push('Component ids, materials, and colors are not serialized. Material-derived masses are recomputed on import; ' +
    'explicit mass-object and parachute masses are carried, and so are mass overrides (with their CG) on nose cones, tubes, transitions and trapezoid fins. A CG override without a mass is refused.');
  omissions.push(
    'Fin-set, parachute, and mass-component axial stations are carried only as ' +
      'tube attachment — exact axial offsets, fin cross-sections, wall thickness, ' +
      'and hollow interiors are not serialized.',
  );
  omissions.push('All components land in a single Stage3Parts block (no staging).');
  if (secantOgive > 0) {
    omissions.push(
      `${secantOgive} secant ogive nosecone${secantOgive === 1 ? '' : 's'} export as ogive ` +
        '(ShapeCode 1): RockSim has no secant ogive code.',
    );
  }
  return preview('RockSim (.rkt)', `${slugify(vehicle.name)}.rkt`, refused, omissions);
}

/**
 * RASP (.eng) motor preview. The record is validateMotorSpec-gated first —
 * an invalid record is refused, never a file the parser would reject.
 * Lossy notes: bare-number designation tokens cannot occupy the RASP name
 * column and are dropped; id/manufacturer/impulse-class/burn-time/dry-mass
 * are not serialized; the header impulse columns are informational (the
 * parser ignores them — the tabulated curve is the only authority).
 */
export function describeEngPreview(motor: MotorSpec): OmissionPreview {
  const filename = `${motor && motor.id ? motor.id : 'motor'}.eng`;
  try {
    validateMotorSpec(motor);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return preview('RASP motor (.eng)', filename, [message], []);
  }
  const droppedTokens = motor.designation
    .trim()
    .split(/\s+/)
    .filter((t) => /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(t));
  const omissions: string[] = [
    'OpenRocket 24.12 rejected this ENG export. Verify compatibility before sharing.',
    'Motor id, manufacturer, impulse class, burn time, and dry mass are not serialized.',
    'Header total-impulse / average-thrust / peak-thrust columns are informational only ' +
      '— the tabulated thrust curve is the sole authority on re-import.',
  ];
  if (droppedTokens.length > 0) {
    omissions.push(
      `Bare-number designation token${droppedTokens.length === 1 ? '' : 's'} ` +
        `"${droppedTokens.join(' ')}" ${droppedTokens.length === 1 ? 'is' : 'are'} dropped: ` +
        'the RASP name column cannot carry numbers without shifting the geometry/mass columns.',
    );
  }
  return preview('RASP motor (.eng)', filename, [], omissions);
}

/**
 * RockSim (.rse) motor preview. Same validateMotorSpec gate as the .eng
 * trigger — an invalid record is refused, never a file the parser rejects.
 *
 * Lossy notes are stated per record, not generically: the RSE document
 * carries manufacturer, code, diameter, length, initial weight, propellant
 * weight, and the thrust curve, and re-import recomputes every impulse
 * metric from the curve. The re-import designation is computed here so the
 * preview names the exact string that comes back (manufacturer-prefixed
 * designations round-trip verbatim; others gain the manufacturer prefix).
 */
export function describeRsePreview(motor: MotorSpec): OmissionPreview {
  const filename = `${motor && motor.id ? motor.id : 'motor'}.rse`;
  try {
    validateMotorSpec(motor);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return preview('RockSim motor (.rse)', filename, [message], []);
  }
  const manufacturer = motor.manufacturer.trim() || 'Unknown';
  const designation = motor.designation.trim() || 'Unnamed Motor';
  const carriesPrefix =
    manufacturer !== 'Unknown' &&
    designation.toLowerCase().startsWith(manufacturer.toLowerCase() + ' ');
  const code = carriesPrefix
    ? designation.slice(manufacturer.length + 1).trim() || designation
    : designation;
  const reimported = [manufacturer !== 'Unknown' ? manufacturer : null, code]
    .filter((s): s is string => !!s)
    .join(' ')
    .trim() || 'Unnamed Motor';
  const omissions: string[] = [
    'OpenRocket 24.12 found no records in this RSE export. Verify compatibility before sharing.',
    'Motor id, impulse class, average thrust, peak thrust, and burn time are not ' +
      'serialized; every impulse metric is recomputed from the thrust curve on re-import.',
    'Geometry is written in millimetres and masses in grams (exact unit round-trip).',
  ];
  omissions.push(
    carriesPrefix
      ? `Designation "${designation}" round-trips exactly as <manufacturer> "${manufacturer}" + <code> "${code}".`
      : `Designation "${designation}" re-imports as "${reimported}": the code element cannot ` +
          `carry a separate manufacturer, so the "${manufacturer}" prefix is added on read.`,
  );
  return preview('RockSim motor (.rse)', filename, [], omissions);
}

/**
 * Waiver-containment (.kml) preview from a recorded native trajectory.
 * Missing telemetry is refused; stale snapshots are explicitly disclosed.
 */
export function describeKmlPreview(run: KmlRunSnapshot | null, slug: string): OmissionPreview {
  const filename = `${slug}-containment.kml`;
  if (!run) {
    return preview('Waiver containment (.kml)', filename, [
      'No committed run yet — run Flight Sim first; the KML landing cloud ' +
        'and flight path are serialized from committed trajectory telemetry.',
    ], []);
  }
  if (run.telemetry.length === 0) {
    return preview('Waiver containment (.kml)', filename, [
      `Run "${run.runKey}" carries no recorded telemetry payload; there is nothing to serialize.`,
    ], []);
  }
  const omissions: string[] = [
    'Coordinates are the simulation local ENU frame (metres from the pad), not ' +
      'georeferenced — the consumer must apply a georeferencing transform before globe use.',
    'Single committed trajectory only (touchdown point + flight path), not a Monte Carlo dispersion cloud.',
    'Exports freeze at click time: this file serializes the run snapshot exactly as ' +
      'committed under its runKey, not a re-evaluation of current inputs.',
  ];
  if (run.freshness === 'stale') {
    omissions.push(
      `Run "${run.runKey}" is STALE (inputs changed after it committed): the export is a ` +
        'frozen snapshot of that run at click time, and live views re-evaluate current ' +
        'inputs with a freshness marker.',
    );
  }
  return preview('Waiver containment (.kml)', filename, [], omissions);
}

/** Guard: a published payload point must carry a finite position triple. */
function isPublishedTrackPoint(p: unknown): p is { position: { x: number; y: number; z: number } } {
  if (typeof p !== 'object' || p === null || !('position' in p)) return false;
  const pos = p.position;
  if (typeof pos !== 'object' || pos === null) return false;
  if (!('x' in pos) || !('y' in pos) || !('z' in pos)) return false;
  return (
    typeof pos.x === 'number' &&
    typeof pos.y === 'number' &&
    typeof pos.z === 'number' &&
    Number.isFinite(pos.x) &&
    Number.isFinite(pos.y) &&
    Number.isFinite(pos.z)
  );
}

/**
 * Resolves the KML inputs from a committed run snapshot (touchdown + track).
 * Fail-closed on the payload channel the S2 projection leaves empty today:
 * no points, or a structurally invalid point, throws instead of emitting a
 * fabricated track.
 */
export function buildKmlInputs(run: KmlRunSnapshot): KmlExportInputs {
  const telemetry = run.telemetry;
  if (telemetry.length === 0) {
    throw new Error('buildKmlInputs: committed run carries no telemetry points');
  }
  const positions = telemetry.map((p, i) => {
    if (!isPublishedTrackPoint(p)) {
      throw new TypeError(
        `buildKmlInputs: telemetry point ${i} is not a published track point ` +
          '(finite position.x/y/z required)',
      );
    }
    return p.position;
  });
  const last = positions[positions.length - 1];
  const landings = [{ x: last.x, y: last.y }];
  return { landings, apogeeTrack: positions };
}

function describeMeshPreview(
  vehicle: RocketVehicle,
  title: string,
  extension: string,
): OmissionPreview {
  const filename = `${slugify(vehicle.name)}.${extension}`;
  const skipped: string[] = [];
  const curvedTransitions: string[] = [];
  for (const comp of vehicle.components) {
    if (comp.type === 'masscomponent' || comp.type === 'parachute') skipped.push(comp.name);
    if (comp.type === 'transition' && comp.shape !== undefined && comp.shape !== 'conical') {
      curvedTransitions.push(`${comp.name} (${comp.shape})`);
    }
  }
  let solidCount = 0;
  try {
    solidCount = tessellateVehicle(vehicle).solids.length;
  } catch (err) {
    // The tessellator is the authority: its refusal is the preview refusal,
    // so preview and download cannot disagree.
    const message = err instanceof Error ? err.message : String(err);
    return preview(title, filename, [message], []);
  }
  const omissions: string[] = [
    `Outer mold line only: ${solidCount} faceted solid${solidCount === 1 ? '' : 's'}; ` +
      'hollow interiors, wall thickness, body-tube inner diameter, motor mounts, ' +
      'and fin cross-section shaping are not modeled.',
    'Faceted planar approximation — no BREP curves beyond straight facets.',
  ];
  if (curvedTransitions.length > 0) {
    omissions.push(
      `Curved transition${curvedTransitions.length === 1 ? '' : 's'} tessellated as straight conical frustum${curvedTransitions.length === 1 ? '' : 's'}: ${curvedTransitions.join(', ')}.`,
    );
  }
  if (skipped.length > 0) {
    omissions.push(
      `Skipped internal hardware (not outer-mold-line geometry): ${skipped.map((n) => `"${n}"`).join(', ')}.`,
    );
  }
  return preview(title, filename, [], omissions);
}

/**
 * STEP (AP203 OML solid-model) preview. OML-only: internal payload and
 * recovery hardware are skipped; the tessellator's own refusal (no axial
 * body, fin set before any tube, degenerate geometry) blocks the download.
 */
export function describeStepPreview(vehicle: RocketVehicle): OmissionPreview {
  const base = describeMeshPreview(vehicle, 'STEP solid model (.step)', 'step');
  if (!base.canExport) return base;
  return {
    ...base,
    omissions: [
      ...base.omissions,
      'SI metre LENGTH_UNIT declared. Check scale in your CAD application. ' +
        'Repeated exports of the same solids are byte-identical.',
    ],
  };
}

/**
 * Binary STL preview. Same OML mesh as STEP, plus the STL convention:
 * no unit declaration (SI metres by header text and documentation) and
 * facet normals recomputed from the stored winding.
 */
export function describeStlPreview(vehicle: RocketVehicle): OmissionPreview {
  const base = describeMeshPreview(vehicle, 'Binary STL (.stl)', 'stl');
  if (!base.canExport) return base;
  return {
    ...base,
    omissions: [
      ...base.omissions,
      'Separate shells meet at part boundaries. A mesh editor that merges coincident vertices may report non-manifold edges. Use this file for visualization only.',
      'STL carries no unit declaration: coordinates are SI metres by convention ' +
        '(noted in the 80-byte header); facet normals are recomputed from winding.',
    ],
  };
}
