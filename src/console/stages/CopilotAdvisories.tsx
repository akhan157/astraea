/**
 * Copilot, folded into Verify: the rule-based advisory checks run on the same
 * design the scorecard judges (liftoff stability with the motor loaded, the
 * mission's target apogee) and refresh quietly as the design changes. Each
 * advisory is one row; why it differs from the scorecard is behind its `?`.
 * Suggested fixes never apply themselves: one click, one undo step.
 */
import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, CircleHelp, Loader2, RefreshCw, Sparkles, XCircle } from 'lucide-react';
import { answer, type CopilotAnswer } from '../../copilot/assistant';
import { nativeEngine, type FlightCase } from '../../copilot/engine';
import { applyFix } from '../../copilot/apply';
import type { CheckResult } from '../../copilot/types';
import { calibrationEngineStatus } from '../../application/calibrationApplicability';
import { rulesetOf } from '../../application/rulesets';
import { getEngineIdentity } from '../../engine';
import { useProjectStore } from '../../state/project';
import { currentRunKey, useWS } from '../store';
import { C } from '../kit/theme';
import { InfoPopover } from '../kit/InfoPopover';
import { isCandidateFlightModel, resolveFlightModel } from '../../application/flightModel';
import { stabilityBreakdown } from '../data/adapter';
import { withLiftoffStability } from '../data/liftoffStability';
import { copilotProfile, quantityText } from '../shell/CopilotPanel';
import { show } from '../kit/units';
import { Card } from './common';

const WHY: Partial<Record<CheckResult['id'], string>> = {
  'rail-exit': 'The same limit as Checks: the stricter of the app\'s own and your selected ruleset\'s.',
  'descent-rate': 'The same limit as Checks: the stricter of the app\'s own and your selected ruleset\'s.',
  'apogee-target': 'Judged against the target apogee set in Flight → Mission & Weather.',
  'boattail-separation': 'A drag-model limitation, not a safety check.',
  'stability-high': 'The scorecard shows this as a caution, not a failure. Too much stability is not a safety problem; it costs altitude and weathercocks into wind.',
};

const ICON: Record<CheckResult['status'], { I: typeof CheckCircle2; color: string; text: string }> = {
  pass: { I: CheckCircle2, color: C.ok, text: 'Pass' },
  fail: { I: XCircle, color: C.warn, text: 'Advisory' },
  'not-evaluated': { I: CircleHelp, color: C.unknown, text: 'Not evaluated' },
};

export function CopilotAdvisories() {
  const s = useWS();
  const design = s.design;
  const [reply, setReply] = useState<{ value: CopilotAnswer; inputKey: string | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [applied, setApplied] = useState<string | null>(null);
  const seq = useRef(0);
  const candidateSelected = isCandidateFlightModel(resolveFlightModel(design.flightModel));
  const isStaged = Boolean(design.vehicle.staging && design.vehicle.staging.stages.length > 1);
  const evaluate = async () => {
    const mine = ++seq.current;
    setBusy(true); setError(null);
    const inputKey = currentRunKey();
    try {
      const motor = s.motor();
      const workspace = useProjectStore.getState().project.workspace;
      const launch = workspace.launch;
      let flightCase: FlightCase | null = null;
      if (motor && !isStaged) {
        if (design.dragCalibration !== undefined) {
          const calStatus = calibrationEngineStatus(design.dragCalibration, await getEngineIdentity());
          if (calStatus === 'different' || calStatus === 'unknown') {
            if (mine === seq.current) {
              setError(
                calStatus === 'different'
                  ? 'Active drag calibration was fitted on a different engine; refit or remove it before running advisories.'
                  : 'Active drag calibration fit engine cannot be verified; refit or remove it before running advisories.',
              );
            }
            return;
          }
        }
        flightCase = {
          motor,
          launch,
          ...(design.options.dragCdScale === undefined ? {} : { dragCdScale: design.options.dragCdScale }),
          ...(design.options.windTable === undefined ? {} : { windTable: design.options.windTable }),
        };
      }
      const value = await answer('check my rocket', {
        vehicle: design.vehicle,
        engine: withLiftoffStability(nativeEngine, motor, stabilityBreakdown),
        flightCase,
        profile: copilotProfile(design.mission.targetApogeeM, s.units, rulesetOf(workspace.ruleset, workspace.customRules).thresholds, design.mission.apogeeTolerancePct),
      });
      if (mine === seq.current) setReply({ value, inputKey });
    } catch (err) {
      if (mine === seq.current) setError(err instanceof Error ? err.message : String(err));
    } finally {
      if (mine === seq.current) setBusy(false);
    }
  };
  // Re-evaluate quietly after the design settles; a burst of edits is one evaluation.
  useEffect(() => {
    if (candidateSelected || !s.native) return;
    const timer = setTimeout(() => { void evaluate(); }, 700);
    return () => clearTimeout(timer);
  }, [design, s.units, candidateSelected, s.native]); // eslint-disable-line react-hooks/exhaustive-deps
  const checks = reply?.value.checks ?? [];
  const fixes = (reply?.value.fixes ?? []).filter((f) => f.kind === 'vehicle-edit');
  const open = checks.filter((c) => c.status === 'fail').length;
  const notEvaluated = checks.filter((c) => c.status === 'not-evaluated').length;
  return (
    <Card data-copilot-advisories title={<span className="inline-flex items-center gap-1.5"><Sparkles size={11} aria-hidden="true" />Copilot advisories</span>}
      info={<><p>Rule-based engineering checks from the Astraea engine, on the same design the scorecard judges. Advisories are team-practice guidance; they never change pass/fail above.</p><p>Suggestions apply only when you click them, as one undoable edit.</p></>}
      right={<>
        <span className="text-[11px]" style={{ color: C.dim }}>{busy ? 'Checking…' : reply ? `${open === 0 ? 'No advisories' : `${open} to look at`}${notEvaluated > 0 ? ` · ${notEvaluated} not evaluated` : ''}` : ''}</span>
        <button type="button" onClick={() => void evaluate()} disabled={busy || candidateSelected || !s.native} aria-label="Re-run Copilot advisories" title="Re-run advisories" className="ws-icon-btn grid h-6 w-6 place-items-center rounded disabled:opacity-40">
          {busy ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />}
        </button>
      </>}>
      {candidateSelected && <p className="text-[12px]" style={{ color: C.muted }}>Not evaluated for the experimental candidate model.</p>}
      {!candidateSelected && isStaged && <p className="mb-1.5 text-[11.5px]" style={{ color: C.warn }}>Multi-stage flight advisories are not evaluated yet; stability and geometry checks still run.</p>}
      {!candidateSelected && !s.native && <p className="text-[12px]" style={{ color: C.muted }}>The engine is unavailable in this browser.</p>}
      {!candidateSelected && s.native && <p className="mb-1.5 text-[11.5px]" style={{ color: C.dim }}>Quick estimates for the design as it is now. The checks use your last full run, so the numbers can differ.</p>}
      {error && <p role="alert" className="text-[12px]" style={{ color: C.bad }}>{error}</p>}
      {!reply && !error && !candidateSelected && s.native && <p className="text-[12px]" style={{ color: C.dim }}>Evaluating the current design…</p>}
      {checks.length > 0 && (
        <ul className="-mx-1" style={{ opacity: busy ? 0.6 : 1 }}>
          {checks.map((c) => {
            const { I, color, text } = ICON[c.status];
            // Altitudes read in m/ft, not mm/in: a metre quantity above 10 m is a distance.
            const value = !c.value ? null : c.value.unit === 'm' && Math.abs(c.value.value) >= 10 ? (() => { const d = show(c.value.value, 'dist', s.units, 0); return `${d.text} ${d.unit}`; })() : quantityText(c.value.value, c.value.unit, s.units);
            return (
              <li key={c.id} data-copilot-check={c.id} className="grid grid-cols-[16px_minmax(0,1fr)_auto] items-start gap-2.5 rounded px-1 py-1.5" style={{ borderBottom: `1px solid ${C.line}` }}>
                <I size={14} color={color} aria-hidden="true" className="mt-[1px]" />
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 text-[12.5px]">
                    <span className="truncate">{c.title}</span>
                    {WHY[c.id] && <InfoPopover title={c.title} label={`Why ${c.title} is an advisory`}><p>{WHY[c.id]}</p><p>{c.message}</p></InfoPopover>}
                  </div>
                  <div className="truncate text-[11.5px]" style={{ color: C.dim }} title={c.message}>{c.message}</div>
                </div>
                <div className="text-right">
                  <div className="font-geist-mono text-[12px] tnum" style={{ color: C.fg }}>{value ?? '—'}</div>
                  <div className="font-geist-mono text-[10.5px]" style={{ color }}>{text} · {c.threshold}</div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {fixes.length > 0 && (
        <div className="mt-2.5 space-y-1.5">
          <div className="ws-eyebrow">Suggested fixes</div>
          {fixes.map((fix, i) => (
            <div key={i} className="flex items-center gap-2 rounded-md px-2.5 py-1.5 text-[12px]" style={{ background: C.sunken, border: `1px solid ${C.line}` }}>
              <span className="min-w-0 flex-1 truncate" title={fix.summary}>{fix.summary}</span>
              {fix.caveats.length > 0 && <InfoPopover title="Caveats" label="Fix caveats">{fix.caveats.map((t) => <p key={t}>{t}</p>)}</InfoPopover>}
              <button type="button" className="ws-ghost h-6 shrink-0 rounded px-2 text-[11px]" disabled={busy} onClick={() => {
                const result = applyFix(fix, reply!.inputKey);
                setApplied(result.ok ? 'Applied as one undoable edit.' : result.reason);
              }}>Apply</button>
            </div>
          ))}
        </div>
      )}
      {applied && <p role="status" className="mt-2 text-[11.5px]" style={{ color: C.muted }}>{applied}</p>}
    </Card>
  );
}
