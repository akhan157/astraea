/**
 * Astraea RockSim (.rkt) File Adapter — Export
 * Writes a RocketVehicle as Apogee RockSim XML, mirroring the exact node and
 * attribute names that src/formats/rktParser.ts reads (Len/AftDia/OD/ID,
 * ForeDia, FinSet/SemiSpan/SweepDistance, Dia/Weight, Mass, ShapeCode,
 * Stage*Parts, AttachedParts). Units follow the parser's contract: lengths in
 * mm, masses in grams, and every geometric field shown keeps the SI value
 * carried by the normalized vehicle.
 *
 * Unsupported component types fail closed: the export throws an
 * UnsupportedRktComponentError naming the component rather than emitting a
 * node the importer would misread or drop.
 */

import { internalPartMassKg } from '../core/internalParts';
import { structuralMassAtDensity } from '../core/mass';
import {
  RocketVehicle,
  RocketComponent,
  NoseconeShape,
} from '../core/types';

export class UnsupportedRktComponentError extends Error {
  constructor(component: RocketComponent) {
    super(
      `Unsupported RockSim (.rkt) component type "${component.type}" on component "${component.name}": ` +
        'RockSim export supports nosecone, bodytube, transition, trapezoidfinset, masscomponent, and parachute.',
    );
    this.name = 'UnsupportedRktComponentError';
  }
}

const KNOWN_MASS_TYPES: ReadonlySet<RocketComponent['type']> = new Set(['nosecone', 'bodytube', 'transition', 'trapezoidfinset']);

/**
 * Shared with omission previews: overrides RockSim cannot carry. Structural parts
 * write a positive mass override (with its CG) as KnownMass/KnownCG; internal parts
 * fold it into their MassObject. RockSim has no CG-only override, and its zero
 * KnownMass means "not set", so those still fail closed.
 */
export function rktOverrideRefusals(component: RocketComponent): string[] {
  // RockSim has no node for these at all; that refusal is the one to show.
  if (component.type === 'freeformfinset' || component.type === 'ellipticalfinset') return [];
  const massWritten = component.massOverride !== undefined && component.massOverride > 0
    && (KNOWN_MASS_TYPES.has(component.type) || component.type === 'internal');
  return (['massOverride', 'cgOverride'] as const)
    .filter((field) => component[field] !== undefined && !(massWritten && (field === 'massOverride' || KNOWN_MASS_TYPES.has(component.type))))
    .map((field) => `"${component.name}" carries ${field}; RockSim export refuses unsupported mass/CG overrides rather than dropping them.`);
}

/** KnownMass/KnownCG nodes for a structural part with a mass override. RockSim's one flag governs both, so the CG is always written. */
function knownMassNodes(comp: Parameters<typeof structuralMassAtDensity>[0], indent: string): string[] {
  if (comp.massOverride === undefined) return [];
  const { mass, localCG } = structuralMassAtDensity(comp, 1); // the override wins; density is unused
  return [
    `${indent}<KnownMass>${toRktUnit(mass)}</KnownMass>`,
    `${indent}<KnownCG>${toRktUnit(localCG)}</KnownCG>`,
    `${indent}<UseKnownCG>1</UseKnownCG>`,
  ];
}

/** XML text escaping (attribute-safe; used for element text). */
function xmlEscape(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * Converts a normalized SI value (m or kg) into the RockSim unit the parser
 * reads (mm or g): value * 1000, rounded to 3 decimal places so float noise
 * (e.g. 311.00000000000006) never leaks into the file.
 */
function toRktUnit(value: number): number {
  return Math.round(value * 1000 * 1000) / 1000;
}

/**
 * Maps Astraea NoseconeShape to RockSim ShapeCode:
 *   0 = Conical, 1 = Ogive, 2 = Parabolic, 3 = Elliptical,
 *   4 = Power series (ShapeParameter = n), 5 = Parabolic series,
 *   6 = Haack series (ShapeParameter = 0 for Von Kármán, 0.333333 for LV-Haack).
 * Secant ogive has no native RockSim code and exports as ogive (ShapeCode 1).
 */
function shapeCode(shape: NoseconeShape): number {
  switch (shape) {
    case 'conical': return 0;
    case 'ogive': return 1;
    case 'parabolic': return 5;
    case 'elliptical': return 3;
    case 'powerlaw': return 4;
    case 'vonkarman':
    case 'lvhaack': return 6;
    case 'secantogive':
    default: return 1;
  }
}

function shapeParameterFor(shape: NoseconeShape, shapeParameter?: number): number | undefined {
  if (shape === 'powerlaw') return shapeParameter ?? 0.5;
  if (shape === 'vonkarman') return 0;
  if (shape === 'lvhaack') return 0.333333;
  if (shape === 'parabolic') return 1;
  return undefined;
}

/**
 * Exports a RocketVehicle as a RockSim (.rkt) XML string.
 * Throws UnsupportedRktComponentError on component types the RockSim format
 * cannot represent (elliptical fin sets are read back as trapezoid by the
 * importer, so they are refused rather than silently lossy).
 */
export function exportRkt(vehicle: RocketVehicle): string {
  assertSupported(vehicle.components);

  const lines: string[] = [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<RockSimDocument>',
    '  <FileVersion>4</FileVersion>',
    '  <DesignInformation>',
    '    <RocketDesign>',
    `      <Name>${xmlEscape(vehicle.name)}</Name>`,
    `      <Designer>${xmlEscape(vehicle.author || 'Astraea User')}</Designer>`,
    '      <Stage3Parts>',
  ];

  // Fin/parachute/mass components attach to the most recent body tube, exactly
  // where the importer's traverseAttached looks for them (AttachedParts).
  let attachedParts: string[] | null = null;

  const closeBodyTube = (): void => {
    if (attachedParts) {
      if (attachedParts.length > 0) {
        lines.push('          <AttachedParts>');
        lines.push(...attachedParts);
        lines.push('          </AttachedParts>');
      }
      lines.push('        </BodyTube>');
      attachedParts = null;
    }
  };

  for (const comp of vehicle.components) {
    switch (comp.type) {
      case 'nosecone': {
        closeBodyTube();
        const param = shapeParameterFor(comp.shape, comp.shapeParameter);
        lines.push(
          '        <NoseCone>',
          `          <PartName>${xmlEscape(comp.name)}</PartName>`,
          `          <ShapeCode>${shapeCode(comp.shape)}</ShapeCode>`,
          ...(param !== undefined ? [`          <ShapeParameter>${param}</ShapeParameter>`] : []),
          `          <Len>${toRktUnit(comp.length)}</Len>`,
          `          <AftDia>${toRktUnit(comp.baseDiameter)}</AftDia>`,
          `          <WallThickness>${toRktUnit(comp.wallThickness)}</WallThickness>`,
          ...knownMassNodes(comp, '          '),
          '        </NoseCone>',
        );
        break;
      }
      case 'bodytube': {
        closeBodyTube();
        lines.push(
          '        <BodyTube>',
          `          <PartName>${xmlEscape(comp.name)}</PartName>`,
          `          <Len>${toRktUnit(comp.length)}</Len>`,
          `          <OD>${toRktUnit(comp.outerDiameter)}</OD>`,
          `          <ID>${toRktUnit(comp.innerDiameter)}</ID>`,
          ...knownMassNodes(comp, '          '),
        );
        if (comp.isMotorMount) {
          lines.push('          <MotorMount>');
          if (comp.assignedMotorId) {
            lines.push(`            <Motor>${xmlEscape(comp.assignedMotorId)}</Motor>`);
          }
          lines.push('          </MotorMount>');
        }
        attachedParts = [];
        break;
      }
      case 'transition': {
        closeBodyTube();
        lines.push(
          '        <Transition>',
          `          <PartName>${xmlEscape(comp.name)}</PartName>`,
          `          <Len>${toRktUnit(comp.length)}</Len>`,
          `          <ForeDia>${toRktUnit(comp.foreDiameter)}</ForeDia>`,
          `          <AftDia>${toRktUnit(comp.aftDiameter)}</AftDia>`,
          `          <WallThickness>${toRktUnit(comp.wallThickness)}</WallThickness>`,
          ...knownMassNodes(comp, '          '),
          '        </Transition>',
        );
        break;
      }
      case 'trapezoidfinset': {
        assertAttachedTube(comp, attachedParts);
        attachedParts.push(
          '          <FinSet>',
          `            <PartName>${xmlEscape(comp.name)}</PartName>`,
          `            <LocationMode>0</LocationMode>`,
          `            <Xb>${toRktUnit(comp.axialOffset)}</Xb>`,
          `            <FinCount>${comp.finCount}</FinCount>`,
          `            <RootChord>${toRktUnit(comp.rootChord)}</RootChord>`,
          `            <TipChord>${toRktUnit(comp.tipChord)}</TipChord>`,
          `            <SemiSpan>${toRktUnit(comp.span)}</SemiSpan>`,
          `            <SweepDistance>${toRktUnit(comp.sweepLength)}</SweepDistance>`,
          `            <Thickness>${toRktUnit(comp.thickness)}</Thickness>`,
          ...knownMassNodes(comp, '            '),
          '          </FinSet>',
        );
        break;
      }
      case 'masscomponent': {
        assertAttachedTube(comp, attachedParts);
        attachedParts.push(
          '          <MassObject>',
          `            <PartName>${xmlEscape(comp.name)}</PartName>`,
          `            <LocationMode>0</LocationMode>`,
          `            <Xb>${toRktUnit(comp.axialOffset)}</Xb>`,
          `            <Len>${toRktUnit(comp.length)}</Len>`,
          `            <Mass>${toRktUnit(comp.mass)}</Mass>`,
          '          </MassObject>',
        );
        break;
      }
      case 'internal': {
        // RockSim's own internal-part nodes are not written; the part keeps its mass as a MassObject.
        assertAttachedTube(comp, attachedParts);
        attachedParts.push(
          '          <MassObject>',
          `            <PartName>${xmlEscape(comp.name)}</PartName>`,
          `            <LocationMode>0</LocationMode>`,
          `            <Xb>${toRktUnit(comp.axialOffset)}</Xb>`,
          `            <Mass>${toRktUnit(internalPartMassKg(comp))}</Mass>`,
          '          </MassObject>',
        );
        break;
      }
      case 'parachute': {
        assertAttachedTube(comp, attachedParts);
        attachedParts.push(
          '          <Parachute>',
          `            <PartName>${xmlEscape(comp.name)}</PartName>`,
          `            <LocationMode>0</LocationMode>`,
          `            <Xb>${toRktUnit(comp.axialOffset)}</Xb>`,
          `            <Dia>${toRktUnit(comp.diameter)}</Dia>`,
          `            <Cd>${comp.cd}</Cd>`,
          `            <Weight>${toRktUnit(comp.mass)}</Weight>`,
          '          </Parachute>',
        );
        break;
      }
      case 'ellipticalfinset':
      default:
        // Fail closed: never emit a node the importer would misread.
        throw new UnsupportedRktComponentError(comp);
    }
  }
  closeBodyTube();

  lines.push('      </Stage3Parts>', '    </RocketDesign>', '  </DesignInformation>', '</RockSimDocument>');
  return lines.join('\n');
}

/** Validates every component before any XML is emitted (fail closed up front). */
function assertSupported(components: RocketComponent[]): void {
  for (const comp of components) {
    const overrides = rktOverrideRefusals(comp);
    if (overrides.length > 0) throw new Error(overrides.join(' '));
    switch (comp.type) {
      case 'nosecone':
      case 'bodytube':
      case 'transition':
      case 'trapezoidfinset':
      case 'masscomponent':
      case 'internal':
      case 'parachute':
        break;
      default:
        throw new UnsupportedRktComponentError(comp);
    }
  }
}

/**
 * Fin sets, parachutes, and mass components physically attach to a body tube;
 * the importer only finds them nested there. A component of this kind with no
 * preceding body tube cannot be represented — fail closed rather than emit
 * XML the importer would silently drop.
 */
function assertAttachedTube(comp: RocketComponent, attachedParts: string[] | null): asserts attachedParts is string[] {
  if (attachedParts === null) {
    throw new Error(
      `Cannot export RockSim (.rkt) component "${comp.name}" (${comp.type}): ` +
        'fin sets, parachutes, and mass components must attach to a body tube, but none precedes it.',
    );
  }
}