/** What the latest run changed: each headline number against the run before it, and the edits in between. */
import { useMemo, useRef } from 'react';
import { landingAvailability } from '../../application/flightLanding';
import { diffDesigns } from '../../console/diff';
import type { FlightRun, Result } from '../../console/data/contract';
import { useUnits } from '../../console/hooks';
import { kindOf, show } from '../../console/kit/units';
import { runName, useWS, type Design, type PreviousFlightSummary } from '../../console/store';
import { useShownRun } from '../tools';

type Units = ReturnType<typeof useUnits>;

/** "up 12 m", "down 0.4 m/s", or "about the same" when the difference is under the digits shown. Nothing when either number is missing. */
export function changeText(now: Result | undefined, was: Result | undefined, units: Units): string | null {
  if (!now || !was || now.unit !== was.unit || !Number.isFinite(now.value) || !Number.isFinite(was.value)) return null;
  const kind = kindOf(now.unit);
  const a = show(now.value, kind, units), b = show(was.value, kind, units), d = show(Math.abs(now.value - was.value), kind, units);
  if (now.value === was.value) return 'no change';
  if (a.text === b.text || !/[1-9]/.test(d.text)) return 'about the same';
  return `${now.value > was.value ? 'up' : 'down'} ${d.text}${d.unit ? ` ${d.unit}` : ''}`;
}

export function changesByHeadline(run: FlightRun, prev: PreviousFlightSummary, units: Units): Record<string, string | null> {
  const a = run.summary, b = prev.summary;
  // The two runs can report touchdown differently; only like is compared with like.
  const landed = landingAvailability(run).available && landingAvailability(prev).available && !a.descentRate === !b.descentRate;
  return {
    apogee: changeText(a.apogee, b.apogee, units),
    mach: changeText(a.maxMach, b.maxMach, units),
    rail: changeText(a.railExitSpeed, b.railExitSpeed, units),
    descent: landed ? changeText(a.descentRate ?? a.landingSpeed, b.descentRate ?? b.landingSpeed, units) : null,
  };
}

/** Names the edits, up to two of them. */
export function editsText(labels: string[]): string | null {
  const names = [...new Set(labels)];
  if (names.length === 0) return null;
  const more = names.length - 2;
  return `You changed ${names.slice(0, 2).join(more > 0 ? ', ' : ' and ')}${more > 0 ? ` and ${more} more` : ''}.`;
}

export function useRunChange(): { by: Record<string, string | null>; note: string | null } {
  const { run } = useShownRun();
  const prev = useWS((s) => s.previous);
  const design = useWS((s) => s.committed?.design);
  const units = useUnits();
  // Only the last run's numbers are kept with a project, so the design it flew is remembered here.
  const flown = useRef<{ run: FlightRun; design: Design; before: { run: FlightRun; design: Design } | null } | null>(null);
  if (run && design && flown.current?.run !== run) flown.current = { run, design, before: flown.current && { run: flown.current.run, design: flown.current.design } };
  const before = flown.current?.before ?? null;
  return useMemo(() => {
    if (!run || !design || !prev) return { by: {}, note: null };
    const known = before && before.run.runNumber !== undefined && before.run.runNumber === prev.runNumber;
    const edits = known ? editsText(diffDesigns(before.design, design).map((c) => c.label)) : null;
    return { by: changesByHeadline(run, prev, units), note: `${runName(run)} compared with ${runName(prev).replace(/^Run /, 'run ')}.${edits ? ` ${edits}` : ''}` };
  }, [run, design, prev, before, units]);
}
