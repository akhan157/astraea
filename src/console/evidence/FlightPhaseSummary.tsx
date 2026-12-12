/**
 * Phase-by-phase recorded vs predicted summary for one revision-linked log.
 * Display only: errors and gaps are reported per phase; nothing is scored
 * pass/fail and nothing feeds calibration.
 */

import React, { useMemo } from 'react';
import type { AltitudeSample } from '../../evidence/altimetry';
import type { FlightRevisionLink, LinkedRevisionState } from '../../evidence/flightLink';
import { summarizeFlightPhases, type PhaseBoundary, type PhaseSummary } from '../../evidence/phaseSummary';
import { keyMatchText } from './FlightLinkEditor';

function f(v: number | null | undefined, digits = 1, unit = ''): string {
  return v === null || v === undefined || !Number.isFinite(v) ? '—' : `${v.toFixed(digits)}${unit}`;
}
function signed(v: number | null | undefined, digits = 1, unit = ''): string {
  return v === null || v === undefined || !Number.isFinite(v) ? '—' : `${v >= 0 ? '+' : ''}${v.toFixed(digits)}${unit}`;
}
function bound(b: PhaseBoundary): string {
  if (b.t === null) return 'missing';
  return b.basis === 'detected' ? f(b.t) : `${f(b.t)} (${b.basis})`;
}

export function FlightPhaseSummary(props: {
  logName: string;
  samples: readonly AltitudeSample[];
  link: FlightRevisionLink;
  revisionState: LinkedRevisionState;
}): React.JSX.Element {
  const { link } = props;
  const outcome = useMemo((): { summary: PhaseSummary } | { error: string } => {
    try {
      return { summary: summarizeFlightPhases(link.prediction, props.samples) };
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) };
    }
  }, [link.prediction, props.samples]);

  return (
    <section aria-label={`Phase summary for ${props.logName}`} className="space-y-3 text-[10px]">
      <dl className="grid grid-cols-1 md:grid-cols-2 gap-x-4 gap-y-1 p-2 rounded-lg border border-con-line bg-con-sunken font-mono" data-flight-provenance="true">
        <div><dt className="inline text-con-dim">Revision: </dt><dd className="inline text-con-fg">{link.revision.label} · {link.revision.vehicleName}{link.revision.variantName ? ` · ${link.revision.variantName}` : ''}</dd></div>
        <div><dt className="inline text-con-dim">Saved: </dt><dd className="inline text-con-fg">{link.revision.createdAt} · hash {link.revision.contentHash.slice(0, 12)}</dd></div>
        <div><dt className="inline text-con-dim">Prediction: </dt><dd className="inline text-con-fg">{link.prediction.runLabel} · key {link.prediction.runKey.slice(0, 12)} · validity {link.prediction.validity}</dd></div>
        <div><dt className="inline text-con-dim">Frozen: </dt><dd className="inline text-con-fg">{link.linkedAt} · {link.prediction.points.length} pts @ 0.1 s · apogee {f(link.prediction.apogeeM)} m</dd></div>
        <div><dt className="inline text-con-dim">Log: </dt><dd className="inline text-con-fg">{link.log.logName} ({link.log.source.toUpperCase()}) · {link.log.sampleCount} pts</dd></div>
        <div><dt className="inline text-con-dim">Log SHA-256: </dt><dd className="inline text-con-fg break-all">{link.log.sourceSha256}</dd></div>
        <div className="md:col-span-2"><dt className="inline text-con-dim">Match: </dt><dd className={`inline ${link.keyMatch === 'matched' ? 'text-con-ok' : 'text-con-warn'}`}>{keyMatchText(link.keyMatch)}</dd></div>
        {link.prediction.dragCalibration && (
          <div className="md:col-span-2 text-con-warn">Prediction was drag-calibrated ({link.prediction.dragCalibration}); comparing it with the log it was fitted to is not an independent check.</div>
        )}
        {props.revisionState !== 'present' && (
          <div className="md:col-span-2 text-con-warn">
            {props.revisionState === 'missing' ? 'Linked revision is no longer in history.' : 'Linked revision content has changed.'} The frozen prediction above is what this log is compared against.
          </div>
        )}
        {link.previous.length > 0 && (
          <div className="md:col-span-2 text-con-dim">
            Earlier links: {link.previous.map((p) => `${p.revisionLabel} / Flight ${p.runToken} (${p.linkedAt.slice(0, 16)} → ${p.replacedAt.slice(0, 16)})`).join('; ')}
          </div>
        )}
      </dl>

      {'error' in outcome ? (
        <div role="alert" className="p-2 bg-con-bad/10 rounded-lg border border-con-bad/40 text-con-bad">{outcome.error}</div>
      ) : (
        <SummaryBody summary={outcome.summary} />
      )}
    </section>
  );
}

function SummaryBody({ summary }: { summary: PhaseSummary }): React.JSX.Element {
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2 font-mono" role="status">
        <span className="px-2 py-0.5 rounded-full bg-white/5 border border-con-line text-con-fg">
          Apogee {f(summary.apogee.recordedM, 0)} m recorded vs {f(summary.apogee.predictedM, 0)} m predicted ({signed(summary.apogee.errPct, 1, '%')})
        </span>
        <span className="px-2 py-0.5 rounded-full bg-white/5 border border-con-line text-con-fg">
          Time to apogee {f(summary.timeToApogee.recordedS)} s vs {f(summary.timeToApogee.predictedS)} s ({summary.timeToApogee.errS === null ? 'not scored' : signed(summary.timeToApogee.errS, 1, ' s')})
        </span>
        <span className="px-2 py-0.5 rounded-full bg-white/5 border border-con-line text-con-fg">
          {summary.sampleCount} samples · median Δt {f(summary.medianDtS, 2)} s · gap &gt; {f(summary.gapThresholdS, 2)} s
        </span>
      </div>
      {summary.apogee.recordedM === null && <p className="text-con-warn">The log does not bracket the peak. Apogee is unscored.</p>}
      <p className="text-con-dim">{summary.alignment.note}</p>
      {(summary.logStartsLate || summary.logEndsEarly) && (
        <p role="status" className="text-con-warn">
          {summary.logStartsLate ? 'The log starts after liftoff. ' : ''}{summary.logEndsEarly ? 'The log ends before touchdown.' : ''}
        </p>
      )}
      <div className="overflow-x-auto">
        <table className="w-full font-mono text-left border-collapse" aria-label="Phase summary">
          <thead className="text-con-dim">
            <tr>
              <th className="py-1 pr-2">Phase</th>
              <th className="py-1 pr-2">Predicted (s)</th>
              <th className="py-1 pr-2">Recorded (s)</th>
              <th className="py-1 pr-2">Duration Δ</th>
              <th className="py-1 pr-2">End alt Δ</th>
              <th className="py-1 pr-2">Rate pred / rec</th>
              <th className="py-1 pr-2">Alt residual mean / RMS</th>
              <th className="py-1 pr-2">Coverage</th>
              <th className="py-1 pr-2">Status</th>
            </tr>
          </thead>
          <tbody>
            {summary.phases.map((p) => (
              <React.Fragment key={p.id}>
                <tr className="border-t border-con-line text-con-fg" data-phase={p.id}>
                  <td className="py-1 pr-2">{p.label}</td>
                  <td className="py-1 pr-2">{f(p.predicted.startS)}–{f(p.predicted.endS)}</td>
                  <td className="py-1 pr-2">{bound(p.recorded.start)} – {bound(p.recorded.end)}</td>
                  <td className="py-1 pr-2">{p.durationErrS === null ? 'not scored' : signed(p.durationErrS, 1, ' s')}</td>
                  <td className="py-1 pr-2">{signed(p.endAltitude.errM, 0, ' m')}</td>
                  <td className="py-1 pr-2">{f(p.meanRate.predictedMs)} / {f(p.meanRate.recordedMs)} m/s</td>
                  <td className="py-1 pr-2">{p.residual.n === 0 ? 'no samples' : `${signed(p.residual.meanM, 0)} / ${f(p.residual.rmsM, 0)} m (n=${p.residual.n})`}</td>
                  <td className="py-1 pr-2">{(p.coverage * 100).toFixed(0)}%</td>
                  <td className={`py-1 pr-2 ${p.status === 'complete' ? 'text-con-ok' : p.status === 'partial' ? 'text-con-warn' : 'text-con-bad'}`}>{p.status}</td>
                </tr>
                {(p.gaps.length > 0 || p.notes.length > 0) && (
                  <tr className="text-con-dim">
                    <td />
                    <td colSpan={8} className="pb-1 pr-2">
                      {p.gaps.map((g) => `${g.kind === 'dropout' ? 'Gap' : g.kind === 'before-log' ? 'Before log' : 'After log'} ${f(g.startS)}–${f(g.endS)} s (${f(g.durationS)} s)`).join('; ')}
                      {p.gaps.length > 0 && p.notes.length > 0 ? ' · ' : ''}
                      {p.notes.join(' ')}
                    </td>
                  </tr>
                )}
              </React.Fragment>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-[9px] text-con-dim leading-snug">
        Times are on the prediction&apos;s time base. Predicted phases come from the frozen run&apos;s events. Recorded boundaries are marked
        detected, estimated or assumed; durations are scored only between detected or estimated boundaries. Coverage counts recorded
        samples no further apart than the gap threshold. Errors are predicted minus recorded. Percentages use the recorded value. These comparisons use a 0.1 s display grid.
      </p>
    </div>
  );
}
