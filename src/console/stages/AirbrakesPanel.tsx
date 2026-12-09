/**
 * Air brakes (coverage-10pct row R10), in the Aero stage.
 *
 * The vehicle's air brakes are a drag-coefficient table over deployment level
 * × Mach on their own reference area, deployed either on a time schedule or by
 * the engine's apogee controller (deploys after burnout in proportion to the
 * predicted overshoot of the target). Nothing reaches the project until the
 * inputs parse; "Apply" and "Remove" are one undoable step each. The run's
 * model manifest names the air-brake model that flew.
 */
import { useMemo, useState } from 'react';
import { AlertCircle, CheckCircle2, Sparkles } from 'lucide-react';
import type { Airbrakes } from '../../core/types';
import { useProjectStore } from '../../state/project';
import { usePreviewDesign } from '../hooks';
import { C } from '../kit/theme';
import { Button } from '../kit/Fields';

const AREA = 'w-full rounded px-2 py-1 font-geist-mono text-[12px] outline-none';
const FIELD = 'w-[96px] rounded px-2 py-1 font-geist-mono text-[12.5px] outline-none';
const STYLE = { background: C.sunken, border: `1px solid ${C.line}`, color: C.fg } as const;

/** Realistic starter subsonic/transonic drag-brake table (3 deployment levels × 4 Mach values). */
export const EXAMPLE_AIRBRAKES_PRESET = {
  areaCm2: '32',
  table: [
    '0, 0.1, 0.00',
    '0, 0.5, 0.00',
    '0, 0.85, 0.00',
    '0, 1.1, 0.00',
    '0.5, 0.1, 0.55',
    '0.5, 0.5, 0.60',
    '0.5, 0.85, 0.72',
    '0.5, 1.1, 0.80',
    '1, 0.1, 1.15',
    '1, 0.5, 1.22',
    '1, 0.85, 1.42',
    '1, 1.1, 1.55',
  ].join('\n'),
  schedule: '3.5, 0\n4.0, 1\n11.0, 1\n12.0, 0',
  target: '1500',
  band: '75',
  override: false,
} as const;

const rows = (text: string, width: number, what: string): number[][] => {
  const out = text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'))
    .map((l, i) => {
      const v = l.split(/[\s,;]+/).map(Number);
      if (v.length !== width || v.some((x) => !Number.isFinite(x))) throw new Error(`${what} line ${i + 1}: expected ${width} numbers`);
      return v;
    });
  if (out.length === 0) throw new Error(`${what}: no rows`);
  return out;
};

/** Parse the panel inputs into the vehicle's air-brake record, or throw with the reason. */
export function parseAirbrakes(input: { areaCm2: string; table: string; mode: 'schedule' | 'target'; schedule: string; target: string; band: string; override: boolean }): Airbrakes {
  const area = Number(input.areaCm2) / 1e4;
  if (!(area > 0)) throw new Error('Reference area must be positive.');
  const t = rows(input.table, 3, 'CD table');
  const levels = [...new Set(t.map((r) => r[0]))].sort((a, b) => a - b);
  const machs = [...new Set(t.map((r) => r[1]))].sort((a, b) => a - b);
  if (levels[0] !== 0 || levels[levels.length - 1] !== 1) throw new Error('CD table levels must run from 0 to 1.');
  if (levels.length < 2 || machs.length < 2) throw new Error('CD table needs at least two levels and two Mach values.');
  const cd = levels.map((l) => machs.map((m) => {
    const hit = t.find((r) => r[0] === l && r[1] === m);
    if (!hit) throw new Error(`CD table has no value at level ${l}, Mach ${m}; give every level at every Mach.`);
    if (!(hit[2] >= 0)) throw new Error('CD values must be non-negative.');
    return hit[2];
  }));
  const base = { refAreaM2: area, levels, machs, cd, ...(input.override ? { overrideAirframeDrag: true } : {}) };
  if (input.mode === 'schedule') {
    const s = rows(input.schedule, 2, 'Schedule');
    if (!s.every((p, i) => i === 0 || p[0] > s[i - 1][0])) throw new Error('Schedule times must rise.');
    if (s.some((p) => p[1] < 0 || p[1] > 1)) throw new Error('Schedule levels must lie between 0 and 1.');
    return { ...base, schedule: s.map((p) => [p[0], p[1]] as [number, number]) };
  }
  const target = Number(input.target);
  if (!(target > 0)) throw new Error('Target apogee must be positive.');
  const band = input.band.trim() === '' ? undefined : Number(input.band);
  if (band !== undefined && !(band > 0)) throw new Error('Band must be positive.');
  return { ...base, targetApogeeM: target, ...(band !== undefined ? { bandM: band } : {}) };
}

export function AirbrakesPanel() {
  const vehicle = usePreviewDesign().vehicle;
  const commitStructural = useProjectStore((s) => s.commitStructural);
  const current = vehicle.airbrakes;
  const [areaCm2, setArea] = useState(current ? String(current.refAreaM2 * 1e4) : '');
  const [table, setTable] = useState(current ? current.levels.flatMap((l, i) => current.machs.map((m, j) => `${l}, ${m}, ${current.cd[i][j]}`)).join('\n') : '');
  const [mode, setMode] = useState<'schedule' | 'target'>(current?.targetApogeeM !== undefined ? 'target' : 'schedule');
  const [schedule, setSchedule] = useState(current?.schedule ? current.schedule.map((p) => `${p[0]}, ${p[1]}`).join('\n') : '');
  const [target, setTarget] = useState(current?.targetApogeeM !== undefined ? String(current.targetApogeeM) : '');
  const [band, setBand] = useState(current?.bandM !== undefined ? String(current.bandM) : '');
  const [override, setOverride] = useState(current?.overrideAirframeDrag === true);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const hasAnyInput = areaCm2.trim() !== '' || table.trim() !== '' || (mode === 'schedule' ? schedule.trim() !== '' : target.trim() !== '');
  const validation = useMemo<{ ok: true; summary: string } | { ok: false; error: string } | null>(() => {
    if (!hasAnyInput) return null;
    try {
      const parsed = parseAirbrakes({ areaCm2, table, mode, schedule, target, band, override });
      return {
        ok: true,
        summary: `Valid table: ${parsed.levels.length} levels × ${parsed.machs.length} Mach values · ${mode === 'schedule' ? `${parsed.schedule?.length ?? 0} schedule points` : `target ${parsed.targetApogeeM} m AGL`}`,
      };
    } catch (err) {
      return { ok: false, error: (err as Error).message };
    }
  }, [hasAnyInput, areaCm2, table, mode, schedule, target, band, override]);

  const loadExample = () => {
    setArea(EXAMPLE_AIRBRAKES_PRESET.areaCm2);
    setTable(EXAMPLE_AIRBRAKES_PRESET.table);
    setSchedule(EXAMPLE_AIRBRAKES_PRESET.schedule);
    setTarget(EXAMPLE_AIRBRAKES_PRESET.target);
    setBand(EXAMPLE_AIRBRAKES_PRESET.band);
    setOverride(EXAMPLE_AIRBRAKES_PRESET.override);
    setMessage({ ok: true, text: 'Loaded example subsonic/transonic drag-brake table (3 levels × 4 Mach). Review values and click Apply.' });
  };

  const apply = () => {
    try {
      const ab = parseAirbrakes({ areaCm2, table, mode, schedule, target, band, override });
      commitStructural('Set air brakes', (project) => ({ ...project, vehicle: { ...project.vehicle, airbrakes: ab } }));
      setMessage({ ok: true, text: `Air brakes set: ${ab.levels.length} levels × ${ab.machs.length} Mach values, ${mode === 'schedule' ? 'time schedule' : `target ${ab.targetApogeeM} m`}.` });
    } catch (err) {
      setMessage({ ok: false, text: (err as Error).message });
    }
  };
  const remove = () => {
    commitStructural('Remove air brakes', (project) => {
      const { airbrakes: _gone, ...rest } = project.vehicle;
      return { ...project, vehicle: rest };
    });
    setMessage({ ok: true, text: 'Air brakes removed.' });
  };

  return (
    <div className="flex flex-col gap-2 p-4 text-[12px]" data-testid="airbrakes-panel" style={{ color: C.fg }}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <p className="min-w-0 flex-1" style={{ color: C.muted }}>
          Drag added while the brakes are out: CD at each deployment level (0 closed, 1 fully open) and Mach, on the
          reference area below. Never applied under a parachute.
        </p>
        <Button small onClick={loadExample} title="Populate a realistic subsonic/transonic starter drag-brake table and schedule">
          <Sparkles size={11} aria-hidden="true" />
          Load example table
        </Button>
      </div>
      <label className="flex items-center gap-2">Reference area (cm²)
        <input className={FIELD} style={STYLE} value={areaCm2} onChange={(e) => setArea(e.target.value)} aria-label="Air-brake reference area" />
      </label>
      <label className="flex flex-col gap-1">CD table — one row per point: level, Mach, CD
        <textarea className={AREA} style={STYLE} rows={5} value={table} onChange={(e) => setTable(e.target.value)} aria-label="Air-brake CD table" placeholder={'0, 0.1, 0\n0, 0.9, 0\n1, 0.1, 1.1\n1, 0.9, 1.3'} />
      </label>
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={override} onChange={(e) => setOverride(e.target.checked)} aria-label="Table replaces airframe drag" />
        The table is whole-vehicle drag (replaces the airframe drag while deployed)
      </label>
      <div className="flex gap-3">
        <label className="flex items-center gap-1"><input type="radio" checked={mode === 'schedule'} onChange={() => setMode('schedule')} aria-label="Time schedule" /> Time schedule</label>
        <label className="flex items-center gap-1"><input type="radio" checked={mode === 'target'} onChange={() => setMode('target')} aria-label="Target apogee" /> Target apogee</label>
      </div>
      {mode === 'schedule' ? (
        <label className="flex flex-col gap-1">Schedule — one row per point: seconds after launch, level (closed outside it)
          <textarea className={AREA} style={STYLE} rows={4} value={schedule} onChange={(e) => setSchedule(e.target.value)} aria-label="Air-brake schedule" placeholder={'4, 0\n4.5, 1\n12, 1\n14, 0'} />
        </label>
      ) : (
        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2">Target apogee (m AGL)
            <input className={FIELD} style={STYLE} value={target} onChange={(e) => setTarget(e.target.value)} aria-label="Air-brake target apogee" />
          </label>
          <label className="flex items-center gap-2">Full open at overshoot (m, default 5 %)
            <input className={FIELD} style={STYLE} value={band} onChange={(e) => setBand(e.target.value)} aria-label="Air-brake band" />
          </label>
        </div>
      )}
      {validation && (
        <div
          data-testid="airbrakes-validation"
          role={validation.ok ? 'status' : 'alert'}
          className="flex items-start gap-2 rounded-md px-2.5 py-1.5 text-[11.5px]"
          style={validation.ok
            ? { color: C.ok, border: `1px solid color-mix(in srgb, ${C.ok} 35%, transparent)`, background: `color-mix(in srgb, ${C.ok} 8%, transparent)` }
            : { color: C.bad, border: `1px solid color-mix(in srgb, ${C.bad} 35%, transparent)`, background: `color-mix(in srgb, ${C.bad} 8%, transparent)` }}
        >
          {validation.ok ? <CheckCircle2 size={13} className="mt-0.5 shrink-0" aria-hidden="true" /> : <AlertCircle size={13} className="mt-0.5 shrink-0" aria-hidden="true" />}
          <span>{validation.ok ? validation.summary : validation.error}</span>
        </div>
      )}
      <div className="flex gap-2">
        <Button onClick={apply} primary>Apply</Button>
        {current && <Button onClick={remove}>Remove air brakes</Button>}
      </div>
      {message && (
        <p
          data-testid="airbrakes-message"
          className="rounded-md px-2.5 py-1.5 text-[11.5px]"
          style={message.ok
            ? { color: C.muted, border: `1px solid ${C.line}`, background: C.sunken }
            : { color: C.bad, border: `1px solid color-mix(in srgb, ${C.bad} 35%, transparent)`, background: `color-mix(in srgb, ${C.bad} 8%, transparent)` }}
        >
          {message.text}
        </p>
      )}
    </div>
  );
}
