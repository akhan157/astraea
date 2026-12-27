/**
 * OpenMotor (`.ric`) Solid-Motor File Parser (Labs, Fail-Closed).
 *
 * Parses OpenMotor YAML `.ric` files into Astraea's heterogeneous grain-stack
 * ballistics specification (`CoupledGrainStackSpec`), safely ignoring OpenMotor's
 * Python enum YAML tags (`!!python/object/apply:...`) without executing code.
 *
 * Supported grain types:
 * - `BATES` (including heterogeneous mixed-core / mixed-length BATES stacks)
 * - `Finocyl`
 * - `Star`
 * - `MoonBurner`
 * - `C-Slot` / `CSlot`
 * - `EndBurner`
 * - `RodAndTube`
 *
 * Unsupported custom/bitmap grain geometries (e.g. `D-Grain`, `DXF`, `Custom`),
 * malformed YAML syntax, duplicate fields, and oversized files fail closed with
 * `InvalidRicFileError`.
 */

import type { CoupledGrainStackSpec, GrainSegmentSpec } from '../propulsion/grainRegression';

export class InvalidRicFileError extends Error {
  constructor(message: string) {
    super(`Invalid OpenMotor .ric file: ${message}`);
    this.name = 'InvalidRicFileError';
  }
}

export interface ParsedOpenMotorRic {
  propellantName: string;
  grainSummary: string;
  spec: CoupledGrainStackSpec;
  warnings: string[];
}

export const MAX_RIC_BYTES = 2 * 1024 * 1024;
export const MAX_RIC_GRAINS = 100;

interface RawGrainBlock {
  type: string;
  typeSeen: boolean;
  propsSeen: boolean;
  props: Record<string, string>;
  seenPropKeys: Set<string>;
}

const UNIVERSAL_GAS_CONSTANT_J_KMOL_K = 8314.462618;

function parseNumField(map: Record<string, string>, key: string, ctx: string): number {
  const raw = map[key];
  if (raw === undefined) {
    throw new InvalidRicFileError(`missing required field '${key}' in ${ctx}`);
  }
  const v = Number(raw);
  if (!Number.isFinite(v)) {
    throw new InvalidRicFileError(`non-numeric field '${key}' (${raw}) in ${ctx}`);
  }
  return v;
}

function parseOptNumField(map: Record<string, string>, key: string): number | undefined {
  const raw = map[key];
  if (raw === undefined) return undefined;
  const v = Number(raw);
  return Number.isFinite(v) ? v : undefined;
}

function unquote(v: string, ctx: string): string {
  const t = v.trim();
  if (t.startsWith("'") || t.startsWith('"')) {
    const q = t[0];
    if (t.length < 2 || !t.endsWith(q)) {
      throw new InvalidRicFileError(`malformed YAML: unclosed string quote in ${ctx}`);
    }
    return t.slice(1, -1);
  }
  return t;
}

function recordUniqueField(
  map: Record<string, string>,
  seenKeys: Set<string>,
  key: string,
  rawVal: string,
  ctx: string,
): void {
  if (seenKeys.has(key)) {
    throw new InvalidRicFileError(`duplicate field '${key}' in ${ctx}`);
  }
  seenKeys.add(key);
  if (rawVal.trim() !== '') {
    map[key] = unquote(rawVal, `${ctx}.${key}`);
  }
}

/**
 * Parse an OpenMotor `.ric` YAML string into a `CoupledGrainStackSpec` ready
 * for `simulateCoupledGrainStack`.
 */
export function parseOpenMotorRic(text: string): ParsedOpenMotorRic {
  if (typeof text !== 'string' || text.trim().length === 0) {
    throw new InvalidRicFileError('empty input');
  }
  if (text.length > MAX_RIC_BYTES || new TextEncoder().encode(text).byteLength > MAX_RIC_BYTES) {
    throw new InvalidRicFileError(`file exceeds ${MAX_RIC_BYTES / (1024 * 1024)} MB cap`);
  }

  // Strip any Python YAML tags harmlessly without evaluating them
  const lines = text.replace(/!!python\/\S+/g, '').split(/\r?\n/);

  let section: '' | 'config' | 'grains' | 'nozzle' | 'propellant' = '';
  let sectionIndent = 0;
  let sectionFieldIndent: number | null = null;
  let nestedEmptyIndent: number | null = null;
  let inPropTabs = false;
  let propTabsIndent = 0;
  let propTabItemIndent = 0;
  let propTabFieldIndent: number | null = null;
  let inGrainProps = false;
  let grainListIndent: number | null = null;
  let grainItemIndent = 0;
  let grainPropsIndent = 0;
  let grainPropsFieldIndent: number | null = null;

  const configMap: Record<string, string> = Object.create(null);
  const seenConfigKeys = new Set<string>();
  const nozzleMap: Record<string, string> = Object.create(null);
  const seenNozzleKeys = new Set<string>();
  const propMap: Record<string, string> = Object.create(null);
  const seenPropKeys = new Set<string>();
  const propTabs: Array<{ map: Record<string, string>; seenKeys: Set<string> }> = [];
  const grains: RawGrainBlock[] = [];
  const seenSections = new Set<string>();

  for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
    const rawLine = lines[lineIdx];
    const lineNo = lineIdx + 1;
    if (/^ *\t/.test(rawLine)) {
      throw new InvalidRicFileError(`malformed YAML: tab indentation on line ${lineNo}`);
    }
    const trimmed = rawLine.trim();
    if (trimmed.length === 0 || trimmed.startsWith('#')) continue;
    const indent = rawLine.length - rawLine.trimStart().length;

    // Top-level sections under `data:` (indent 2) or root (indent 0)
    if ((trimmed === 'config:' || trimmed === 'grains:' || trimmed === 'nozzle:' || trimmed === 'propellant:') && indent <= 2) {
      const secName = trimmed.slice(0, -1) as 'config' | 'grains' | 'nozzle' | 'propellant';
      if (seenSections.has(secName)) {
        throw new InvalidRicFileError(`duplicate section '${secName}' on line ${lineNo}`);
      }
      seenSections.add(secName);
      section = secName;
      sectionIndent = indent;
      sectionFieldIndent = null;
      nestedEmptyIndent = null;
      inPropTabs = false;
      inGrainProps = false;
      grainListIndent = null;
      continue;
    }
    if (indent <= 2 && /^[a-zA-Z0-9_]+:$/.test(trimmed) && trimmed !== 'data:') {
      section = '';
      sectionFieldIndent = null;
      nestedEmptyIndent = null;
      inPropTabs = false;
      inGrainProps = false;
      grainListIndent = null;
      continue;
    }
    if (indent <= 2 && trimmed === 'data:') {
      continue;
    }
    if (section === '') {
      // Allow root metadata lines (e.g. `type: ...` or `- 1` after OpenMotor's root enum tag)
      if (/^[a-zA-Z0-9_]+:\s*/.test(trimmed) || trimmed.startsWith('- ')) {
        continue;
      }
      throw new InvalidRicFileError(`malformed YAML syntax on line ${lineNo}: '${trimmed}'`);
    }

    if (section === 'config' || section === 'nozzle') {
      if (indent <= sectionIndent) {
        throw new InvalidRicFileError(`malformed YAML indentation in ${section} on line ${lineNo}: '${trimmed}'`);
      }
      // If we are inside an unrecognized empty sub-mapping (e.g. `extra:\n      throat: 0.025`),
      // keep nested keys scoped out of the parent section instead of flattening them in.
      if (nestedEmptyIndent !== null && indent > nestedEmptyIndent) {
        continue;
      }
      nestedEmptyIndent = null;
      if (sectionFieldIndent === null) {
        sectionFieldIndent = indent;
      } else if (indent !== sectionFieldIndent) {
        throw new InvalidRicFileError(`malformed YAML indentation in ${section} on line ${lineNo}: '${trimmed}'`);
      }
      const m = trimmed.match(/^([a-zA-Z0-9_]+):\s*(.*)$/);
      if (!m) {
        throw new InvalidRicFileError(`malformed YAML in ${section} on line ${lineNo}: '${trimmed}'`);
      }
      const targetMap = section === 'config' ? configMap : nozzleMap;
      const targetSeen = section === 'config' ? seenConfigKeys : seenNozzleKeys;
      recordUniqueField(targetMap, targetSeen, m[1], m[2], section);
      if (m[2].trim() === '') nestedEmptyIndent = indent;
    } else if (section === 'propellant') {
      if (indent <= sectionIndent) {
        throw new InvalidRicFileError(`malformed YAML indentation in propellant on line ${lineNo}: '${trimmed}'`);
      }
      if (!inPropTabs && nestedEmptyIndent !== null && indent > nestedEmptyIndent) {
        continue;
      }
      if (!inPropTabs) nestedEmptyIndent = null;
      if (trimmed === 'tabs:') {
        if (sectionFieldIndent !== null && indent !== sectionFieldIndent) {
          throw new InvalidRicFileError(`malformed YAML indentation in propellant on line ${lineNo}: '${trimmed}'`);
        }
        if (sectionFieldIndent === null) sectionFieldIndent = indent;
        if (seenPropKeys.has('tabs')) {
          throw new InvalidRicFileError(`duplicate 'tabs' section in propellant on line ${lineNo}`);
        }
        seenPropKeys.add('tabs');
        inPropTabs = true;
        propTabsIndent = indent;
        propTabFieldIndent = null;
        continue;
      }
      if (inPropTabs && indent === propTabsIndent && !trimmed.startsWith('- ')) {
        inPropTabs = false;
        nestedEmptyIndent = null;
      }
      if (inPropTabs) {
        if (trimmed.startsWith('- ')) {
          if (indent < propTabsIndent) {
            throw new InvalidRicFileError(`malformed YAML indentation in propellant.tabs on line ${lineNo}: '${trimmed}'`);
          }
          propTabItemIndent = indent;
          propTabFieldIndent = null;
          nestedEmptyIndent = null;
          const tab = { map: Object.create(null) as Record<string, string>, seenKeys: new Set<string>() };
          const rest = trimmed.slice(2).trim();
          if (rest.length > 0) {
            const m = rest.match(/^([a-zA-Z0-9_]+):\s*(.*)$/);
            if (!m) {
              throw new InvalidRicFileError(`malformed YAML in propellant.tabs on line ${lineNo}: '${trimmed}'`);
            }
            propTabFieldIndent = indent + 2;
            recordUniqueField(tab.map, tab.seenKeys, m[1], m[2], `propellant.tabs[${propTabs.length}]`);
            if (m[2].trim() === '') nestedEmptyIndent = propTabFieldIndent;
          }
          propTabs.push(tab);
        } else if (propTabs.length > 0) {
          if (indent <= propTabItemIndent) {
            throw new InvalidRicFileError(`malformed YAML indentation in propellant.tabs on line ${lineNo}: '${trimmed}'`);
          }
          if (nestedEmptyIndent !== null && indent > nestedEmptyIndent) {
            continue;
          }
          nestedEmptyIndent = null;
          if (propTabFieldIndent === null) {
            propTabFieldIndent = indent;
          } else if (indent !== propTabFieldIndent) {
            throw new InvalidRicFileError(`malformed YAML indentation in propellant.tabs on line ${lineNo}: '${trimmed}'`);
          }
          const m = trimmed.match(/^([a-zA-Z0-9_]+):\s*(.*)$/);
          if (!m) {
            throw new InvalidRicFileError(`malformed YAML in propellant.tabs on line ${lineNo}: '${trimmed}'`);
          }
          const curTab = propTabs[propTabs.length - 1];
          recordUniqueField(curTab.map, curTab.seenKeys, m[1], m[2], `propellant.tabs[${propTabs.length - 1}]`);
          if (m[2].trim() === '') nestedEmptyIndent = indent;
        } else {
          throw new InvalidRicFileError(`malformed YAML in propellant.tabs on line ${lineNo}: '${trimmed}'`);
        }
      } else {
        if (sectionFieldIndent === null) {
          sectionFieldIndent = indent;
        } else if (indent !== sectionFieldIndent) {
          throw new InvalidRicFileError(`malformed YAML indentation in propellant on line ${lineNo}: '${trimmed}'`);
        }
        const m = trimmed.match(/^([a-zA-Z0-9_]+):\s*(.*)$/);
        if (!m) {
          throw new InvalidRicFileError(`malformed YAML in propellant on line ${lineNo}: '${trimmed}'`);
        }
        recordUniqueField(propMap, seenPropKeys, m[1], m[2], 'propellant');
        if (m[2].trim() === '') nestedEmptyIndent = indent;
      }
    } else if (section === 'grains') {
      if (
        inGrainProps
        && nestedEmptyIndent !== null
        && (indent > nestedEmptyIndent || (indent === nestedEmptyIndent && trimmed.startsWith('- ')))
      ) {
        continue;
      }
      if (inGrainProps) nestedEmptyIndent = null;
      if (trimmed.startsWith('- ')) {
        if (indent < sectionIndent) {
          throw new InvalidRicFileError(`malformed YAML indentation in grains on line ${lineNo}: '${trimmed}'`);
        }
        if (grainListIndent === null) {
          grainListIndent = indent;
        } else if (indent !== grainListIndent) {
          throw new InvalidRicFileError(`malformed YAML indentation in grains on line ${lineNo}: '${trimmed}'`);
        }
        if (grains.length >= MAX_RIC_GRAINS) {
          throw new InvalidRicFileError(`grain count exceeds cap of ${MAX_RIC_GRAINS}`);
        }
        const g: RawGrainBlock = { type: '', typeSeen: false, propsSeen: false, props: Object.create(null), seenPropKeys: new Set<string>() };
        grains.push(g);
        grainItemIndent = indent;
        grainPropsFieldIndent = null;
        nestedEmptyIndent = null;
        const rest = trimmed.slice(2).trim();
        if (rest === 'properties:') {
          g.propsSeen = true;
          inGrainProps = true;
          grainPropsIndent = indent + 2;
        } else if (rest.length > 0) {
          inGrainProps = false;
          const m = rest.match(/^type:\s*(.+)$/);
          if (!m) {
            throw new InvalidRicFileError(`malformed YAML in grains[${grains.length - 1}] on line ${lineNo}: '${trimmed}'`);
          }
          g.type = unquote(m[1], `grains[${grains.length - 1}].type`);
          g.typeSeen = true;
        } else {
          inGrainProps = false;
        }
        continue;
      }
      if (grains.length === 0) {
        throw new InvalidRicFileError(`malformed YAML in grains on line ${lineNo}: '${trimmed}'`);
      }
      const curIdx = grains.length - 1;
      const cur = grains[curIdx];
      if (trimmed === 'properties:') {
        if (indent <= grainItemIndent) {
          throw new InvalidRicFileError(`malformed YAML indentation in grains[${curIdx}] on line ${lineNo}: '${trimmed}'`);
        }
        if (cur.propsSeen) {
          throw new InvalidRicFileError(`duplicate field 'properties' in grains[${curIdx}]`);
        }
        cur.propsSeen = true;
        inGrainProps = true;
        grainPropsIndent = indent;
        grainPropsFieldIndent = null;
        nestedEmptyIndent = null;
        continue;
      }
      const typeM = trimmed.match(/^type:\s*(.+)$/);
      if (typeM && indent > grainItemIndent && (!inGrainProps || indent <= grainPropsIndent)) {
        if (cur.typeSeen) {
          throw new InvalidRicFileError(`duplicate field 'type' in grains[${curIdx}]`);
        }
        cur.type = unquote(typeM[1], `grains[${curIdx}].type`);
        cur.typeSeen = true;
        inGrainProps = false;
        nestedEmptyIndent = null;
        continue;
      }
      if (inGrainProps) {
        if (indent <= grainPropsIndent) {
          throw new InvalidRicFileError(`malformed YAML indentation in grains[${curIdx}].properties on line ${lineNo}: '${trimmed}'`);
        }
        if (nestedEmptyIndent !== null && indent > nestedEmptyIndent) {
          continue;
        }
        nestedEmptyIndent = null;
        if (grainPropsFieldIndent === null) {
          grainPropsFieldIndent = indent;
        } else if (indent !== grainPropsFieldIndent) {
          throw new InvalidRicFileError(`malformed YAML indentation in grains[${curIdx}].properties on line ${lineNo}: '${trimmed}'`);
        }
        const m = trimmed.match(/^([a-zA-Z0-9_]+):\s*(.*)$/);
        if (!m) {
          throw new InvalidRicFileError(`malformed YAML in grains[${curIdx}].properties on line ${lineNo}: '${trimmed}'`);
        }
        recordUniqueField(cur.props, cur.seenPropKeys, m[1], m[2], `grains[${curIdx}].properties`);
        if (m[2].trim() === '') nestedEmptyIndent = indent;
      } else {
        throw new InvalidRicFileError(`malformed YAML in grains[${curIdx}] on line ${lineNo}: '${trimmed}'`);
      }
    }
  }

  if (grains.length === 0) {
    throw new InvalidRicFileError('no grain definitions found under grains:');
  }
  const throatDiameter = parseNumField(nozzleMap, 'throat', 'nozzle');
  const exitDiameter = parseNumField(nozzleMap, 'exit', 'nozzle');
  if (!(throatDiameter > 0) || !(exitDiameter > throatDiameter)) {
    throw new InvalidRicFileError(
      `nozzle exit (${exitDiameter}) must exceed throat (${throatDiameter})`,
    );
  }
  const expansionRatio = (exitDiameter / throatDiameter) ** 2;
  const nozzleEff = parseOptNumField(nozzleMap, 'efficiency');
  const cstarEfficiency = nozzleEff !== undefined && nozzleEff > 0 && nozzleEff <= 1 ? nozzleEff : 0.94;

  const propDensity = parseNumField(propMap, 'density', 'propellant');
  const firstTab = propTabs[0]?.map;
  if (!firstTab) {
    throw new InvalidRicFileError('propellant is missing burn-rate tabs[]');
  }
  const burnRateCoeffSi = parseNumField(firstTab, 'a', 'propellant.tabs[0]');
  const burnRateExponent = parseNumField(firstTab, 'n', 'propellant.tabs[0]');
  const gamma = parseOptNumField(firstTab, 'k') ?? 1.2;
  const ambPressure = parseOptNumField(configMap, 'ambPressure') ?? 101325;

  const warnings: string[] = [];
  let cstar = parseOptNumField(firstTab, 'cstar');
  if (cstar === undefined) {
    const tempK = parseOptNumField(firstTab, 't');
    const molarMassGPerMol = parseOptNumField(firstTab, 'm');
    if (tempK !== undefined && tempK > 0 && molarMassGPerMol !== undefined && molarMassGPerMol > 0 && gamma > 1) {
      const rSpec = UNIVERSAL_GAS_CONSTANT_J_KMOL_K / molarMassGPerMol;
      const bigGamma = Math.sqrt(gamma) * Math.pow(2 / (gamma + 1), (gamma + 1) / (2 * (gamma - 1)));
      cstar = Math.sqrt(rSpec * tempK) / bigGamma;
      warnings.push(
        `Propellant tab 0 omitted explicit cstar; computed ideal c* = ${cstar.toFixed(0)} m/s from OpenMotor gas properties (t=${tempK} K, m=${molarMassGPerMol} g/mol, k=${gamma}).`,
      );
    } else {
      cstar = 1500;
      warnings.push('Propellant tab 0 omitted cstar and (t, m) gas properties; defaulted to 1500 m/s.');
    }
  }
  if (propTabs.length > 1) {
    warnings.push(
      `Propellant defines ${propTabs.length} pressure-regime burn-rate tabs; Astraea uses tab 0 (a=${burnRateCoeffSi.toExponential(2)}, n=${burnRateExponent}).`,
    );
  }
  if (nozzleMap.slagCoeff !== undefined && Number(nozzleMap.slagCoeff) > 0) {
    warnings.push('Nozzle slag coefficient in .ric is not modeled by Astraea quasi-steady 1D nozzle expansion.');
  }
  if (nozzleMap.erosionCoeff !== undefined && Number(nozzleMap.erosionCoeff) > 0) {
    warnings.push('Nozzle throat erosion coefficient in .ric is not modeled; throat diameter stays constant.');
  }
  if (firstTab.k === undefined) {
    warnings.push('Propellant tab 0 omitted specific heat ratio k; defaulted to 1.20.');
  }

  const segments: GrainSegmentSpec[] = grains.map((g, idx) => {
    const ctx = `grains[${idx}] (${g.type || 'unknown'})`;
    const kindNorm = g.type.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
    const od = parseNumField(g.props, 'diameter', ctx);
    const len = parseNumField(g.props, 'length', ctx);
    const rawInh = (g.props.inhibitedEnds ?? 'Neither').trim().toLowerCase();
    if (rawInh !== 'neither' && rawInh !== 'both') {
      warnings.push(`${ctx}: inhibitedEnds='${g.props.inhibitedEnds}' is approximated as uninhibited ('Neither'); Astraea supports 'Neither' or 'Both'.`);
    }
    const inh = rawInh === 'both';

    if (kindNorm === 'bates') {
      const core = parseNumField(g.props, 'coreDiameter', ctx);
      return { kind: 'bates', outerDiameter: od, coreDiameter: core, length: len, inhibitedEnds: inh };
    }
    if (kindNorm === 'finocyl') {
      const core = parseNumField(g.props, 'coreDiameter', ctx);
      const numFins = Math.round(parseNumField(g.props, 'numFins', ctx));
      const finWidth = parseNumField(g.props, 'finWidth', ctx);
      const finLength = parseNumField(g.props, 'finLength', ctx);
      return {
        kind: 'finocyl',
        outerDiameter: od,
        coreDiameter: core,
        length: len,
        numFins,
        finWidth,
        finLength,
        inhibitedEnds: inh,
      };
    }
    if (kindNorm === 'star' || kindNorm === 'stargrain') {
      const numPoints = Math.round(parseOptNumField(g.props, 'numPoints') ?? parseOptNumField(g.props, 'points') ?? 5);
      const innerD =
        parseOptNumField(g.props, 'innerDiameter') ??
        parseOptNumField(g.props, 'coreDiameter') ??
        od * 0.35;
      return {
        kind: 'star',
        outerDiameter: od,
        length: len,
        points: Math.max(3, numPoints),
        valleyRadius: Math.min(od * 0.45, Math.max(0.001, innerD / 2)),
      };
    }
    if (kindNorm === 'moonburner') {
      const core = parseNumField(g.props, 'coreDiameter', ctx);
      const offset = parseNumField(g.props, 'coreOffset', ctx);
      return { kind: 'moonburner', outerDiameter: od, length: len, coreDiameter: core, offset };
    }
    if (kindNorm === 'cslot') {
      const core = parseNumField(g.props, 'coreDiameter', ctx);
      const slotWidth = parseNumField(g.props, 'slotWidth', ctx);
      return { kind: 'cslot', outerDiameter: od, length: len, coreDiameter: core, slotWidth };
    }
    if (kindNorm === 'endburner') {
      return { kind: 'endburner', outerDiameter: od, length: len };
    }
    if (kindNorm === 'rodtube' || kindNorm === 'rodandtube') {
      const core = parseNumField(g.props, 'coreDiameter', ctx);
      const rod = parseNumField(g.props, 'rodDiameter', ctx);
      return { kind: 'rodtube', outerDiameter: od, length: len, coreDiameter: core, rodDiameter: rod };
    }
    throw new InvalidRicFileError(`unsupported grain geometry '${g.type || 'unknown'}' in ${ctx}`);
  });

  const maxOd = Math.max(...grains.map((g) => Number(g.props.diameter) || 0.05));
  const webStep = Math.max(1e-4, maxOd / 400);

  const kindCounts = new Map<string, number>();
  for (const s of segments) kindCounts.set(s.kind, (kindCounts.get(s.kind) ?? 0) + (s.count ?? 1));
  const grainSummary = [...kindCounts.entries()].map(([k, n]) => `${n}× ${k}`).join(' + ');

  return {
    propellantName: propMap.name ?? 'OpenMotor Propellant',
    grainSummary,
    spec: {
      segments,
      throatDiameter,
      expansionRatio,
      webStep,
      burnRateCoeffSi,
      burnRateExponent,
      propDensity,
      cstar,
      gamma,
      cstarEfficiency,
      cfEfficiency: 0.94,
      ambientPressurePa: ambPressure,
    },
    warnings,
  };
}
