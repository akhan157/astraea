import { useRef } from 'react';
import { useCommittedLiftoffStability, useLiftoffStability } from '../../console/hooks';
import type { FlightRun } from '../../console/data/contract';
import { useShownRun } from '../tools';

/** While editing: against the design last flown. After a run: against the run before it. */
export function useStabilityChange(editing: boolean): string | null {
  const { run } = useShownRun();
  const now = useLiftoffStability()?.margin.value;
  const flown = useCommittedLiftoffStability()?.margin.value;
  const seen = useRef<{ run: FlightRun; margin: number | undefined; before: number | undefined } | null>(null);
  if (run && seen.current?.run !== run) seen.current = { run, margin: flown, before: seen.current?.margin };
  else if (seen.current) seen.current.margin = flown;
  const was = editing ? flown : seen.current?.before;
  if (!run || now === undefined || was === undefined || !Number.isFinite(now) || !Number.isFinite(was)) return null;
  const d = Number((now - was).toFixed(2));
  return d === 0 ? (editing ? null : 'no change') : `${d > 0 ? 'up' : 'down'} ${Math.abs(d).toFixed(2)}`;
}
