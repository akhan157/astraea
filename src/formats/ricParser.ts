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
 * Unsupported custom/bitmap grain geometries (e.g. `D-Grain`, `DXF`, `Custom`)
 * fail closed with an explicit error naming the unsupported grain type.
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

interface RawGrainBlock {
  type: string;
  props: Record<string, string>;
}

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

function unquote(v: string): string {
  const t = v.trim();
  if ((t.startsWith("'") && t.endsWith("'")) || (t.startsWith('"') && t.endsWith('"'))) {
    return t.slice(1, -1);
  }
  return t;
}

/**
 * Parse an OpenMotor `.ric` YAML string into a `CoupledGrainStackSpec` ready
 * for `simulateCoupledGrainStack`.
 */
export function parseOpenMotorRic(text: string): ParsedOpenMotorRic {
  if (typeof text !== 'string' || text.trim().length === 0) {
    throw new InvalidRicFileError('empty input');
  }
  if (text.length > MAX_RIC_BYTES) {
    throw new InvalidRicFileError(`file exceeds ${MAX_RIC_BYTES / (1024 * 1024)} MB cap`);
  }

  // Strip any Python YAML tags harmlessly without evaluating them
  const lines = text.replace(/!!python\/\S+/g, '').split(/\r?\n/);

  let section: '' | 'config' | 'grains' | 'nozzle' | 'propellant' = '';
  let inPropTabs = false;
  let inGrainProps = false;

  const configMap: Record<string, string> = {};
  const nozzleMap: Record<string, string> = {};
  const propMap: Record<string, string> = {};
  const propTabs: Array<Record<string, string>> = [];
  const grains: RawGrainBlock[] = [];

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (trimmed.length === 0 || trimmed.startsWith('#')) continue;
    const indent = rawLine.length - rawLine.trimStart().length;

    // Top-level sections under `data:` (indent 2) or root (indent 0)
    if (trimmed === 'config:' && indent <= 2) {
      section = 'config';
      inPropTabs = false;
      inGrainProps = false;
      continue;
    }
    if (trimmed === 'grains:' && indent <= 2) {
      section = 'grains';
      inPropTabs = false;
      inGrainProps = false;
      continue;
    }
    if (trimmed === 'nozzle:' && indent <= 2) {
      section = 'nozzle';
      inPropTabs = false;
      inGrainProps = false;
      continue;
    }
    if (trimmed === 'propellant:' && indent <= 2) {
      section = 'propellant';
      inPropTabs = false;
      inGrainProps = false;
      continue;
    }
    if (indent <= 2 && /^[a-zA-Z0-9_]+:$/.test(trimmed) && trimmed !== 'data:') {
      section = '';
      inPropTabs = false;
      inGrainProps = false;
      continue;
    }

    if (section === 'config') {
      const m = trimmed.match(/^([a-zA-Z0-9_]+):\s*(.+)$/);
      if (m) configMap[m[1]] = unquote(m[2]);
    } else if (section === 'nozzle') {
      const m = trimmed.match(/^([a-zA-Z0-9_]+):\s*(.+)$/);
      if (m) nozzleMap[m[1]] = unquote(m[2]);
    } else if (section === 'propellant') {
      if (trimmed === 'tabs:') {
        inPropTabs = true;
        continue;
      }
      if (inPropTabs) {
        if (trimmed.startsWith('- ')) {
          const tab: Record<string, string> = {};
          const rest = trimmed.slice(2).trim();
          const m = rest.match(/^([a-zA-Z0-9_]+):\s*(.+)$/);
          if (m) tab[m[1]] = unquote(m[2]);
          propTabs.push(tab);
        } else if (propTabs.length > 0) {
          const m = trimmed.match(/^([a-zA-Z0-9_]+):\s*(.+)$/);
          if (m) propTabs[propTabs.length - 1][m[1]] = unquote(m[2]);
        }
      } else {
        const m = trimmed.match(/^([a-zA-Z0-9_]+):\s*(.+)$/);
        if (m) propMap[m[1]] = unquote(m[2]);
      }
    } else if (section === 'grains') {
      if (trimmed.startsWith('- ')) {
        const g: RawGrainBlock = { type: '', props: {} };
        grains.push(g);
        const rest = trimmed.slice(2).trim();
        if (rest === 'properties:') {
          inGrainProps = true;
        } else {
          inGrainProps = false;
          const m = rest.match(/^type:\s*(.+)$/);
          if (m) g.type = unquote(m[1]);
        }
        continue;
      }
      if (grains.length === 0) continue;
      const cur = grains[grains.length - 1];
      if (trimmed === 'properties:') {
        inGrainProps = true;
        continue;
      }
      const typeM = trimmed.match(/^type:\s*(.+)$/);
      if (typeM && indent <= 4) {
        cur.type = unquote(typeM[1]);
        inGrainProps = false;
        continue;
      }
      if (inGrainProps) {
        const m = trimmed.match(/^([a-zA-Z0-9_]+):\s*(.+)$/);
        if (m) cur.props[m[1]] = unquote(m[2]);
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
  const firstTab = propTabs[0];
  if (!firstTab) {
    throw new InvalidRicFileError('propellant is missing burn-rate tabs[]');
  }
  const burnRateCoeffSi = parseNumField(firstTab, 'a', 'propellant.tabs[0]');
  const burnRateExponent = parseNumField(firstTab, 'n', 'propellant.tabs[0]');
  const cstar = parseOptNumField(firstTab, 'cstar') ?? 1500;
  const gamma = parseOptNumField(firstTab, 'k') ?? 1.2;
  const ambPressure = parseOptNumField(configMap, 'ambPressure') ?? 101325;

  const warnings: string[] = [];
  if (propTabs.length > 1) {
    warnings.push(
      `Propellant defines ${propTabs.length} pressure-regime burn-rate tabs; Astraea uses tab 0 (a=${burnRateCoeffSi.toExponential(2)}, n=${burnRateExponent}).`,
    );
  }

  const segments: GrainSegmentSpec[] = grains.map((g, idx) => {
    const ctx = `grains[${idx}] (${g.type || 'unknown'})`;
    const kindNorm = g.type.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
    const od = parseNumField(g.props, 'diameter', ctx);
    const len = parseNumField(g.props, 'length', ctx);
    const inh = (g.props.inhibitedEnds ?? 'Neither').toLowerCase() === 'both';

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
