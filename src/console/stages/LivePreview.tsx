/**
 * Live tuning readout under the static margin on the Airframe view: an
 * uncommitted flight preview, thrust-to-weight and fin flutter, each against
 * the committed run where one exists.
 */
import type { ReactNode } from 'react';
import { useSizingPreview } from '../shell/sizingGesture';
import { runName, useWS } from '../store';
import { FLUTTER_GATE, LANDING_SPEED_GATE, RAIL_EXIT_GATE } from '../data/adapter';
import { useFlightPreview, useLiveFinFlutter, useThrustToWeight } from '../livePreview';
import { C } from '../kit/theme';
import { touchdownDescentRate } from '../../application/flightLanding';
import { useProjectStore } from '../../state/project';
import { isCandidateFlightModel, resolveFlightModel } from '../../application/flightModel';
import { DeltaChip, ValueUnit } from '../kit/Value';
import type { Kind } from '../kit/units';
import { DragCalibrationChip } from '../evidence/CalibrationChip';

/** Common hobby-rocketry minimum for a stable departure (average thrust : liftoff weight). */
const MIN_THRUST_TO_WEIGHT = 5;

function Row({ label, value, kind, was, warn, digits, title }: { label: string; value: number | null; kind: Kind; was?: number; warn?: boolean; digits?: number; title?: string }): ReactNode {
  return (
    <div className="flex items-baseline justify-between gap-2" title={title}>
      <span style={{ color: warn ? C.warn : C.muted }}>{label}</span>
      <span className="flex items-baseline gap-1.5">
        {value !== null && was !== undefined && <DeltaChip now={value} was={was} kind={kind} digits={digits} />}
        {value === null ? <span style={{ color: C.dim }}>—</span> : <ValueUnit value={value} kind={kind} digits={digits} size="sm" />}
      </span>
    </div>
  );
}

export function LivePreview({ dryMass }: { dryMass?: number }) {
  const committed = useWS((s) => s.committed);
  const calibration = useWS((s) => s.design.dragCalibration);
  const preview = useFlightPreview();
  const tw = useThrustToWeight(dryMass);
  const flutter = useLiveFinFlutter();
  const candidateSelected = useProjectStore((state) => isCandidateFlightModel(resolveFlightModel(state.project.flightModel)));
  const run = candidateSelected ? undefined : committed?.run?.summary;
  const runLabel = candidateSelected ? undefined : committed?.run ? runName(committed.run) : undefined;
  const candidate = committed?.candidate;
  const r = preview.result;
  const sizing = useSizingPreview(s => s.edit !== null);
  const updating = sizing || preview.status === 'waiting' || preview.status === 'running' || (r !== null && !preview.current);
  const unqualified = r !== null && (r.validity !== 'PASS' || !r.enveloped);
  const previewWarning = !unqualified
    ? null
    : r.validity === 'FAIL'
      ? { tone: C.bad, badge: 'invalid run', text: 'Preview flight failed or timed out — numbers below are not valid.' }
      : !r.enveloped
        ? { tone: C.warn, badge: 'outside envelope', text: 'Preview left the modeled Mach/AoA envelope — estimates are extrapolated.' }
        : { tone: C.warn, badge: 'unqualified', text: `Preview validity is ${r.validity} — treat estimates with caution.` };
  const flutterRatio = flutter && r && r.maxVelocity > 0 ? flutter.flutterSpeed / r.maxVelocity : null;

  return (
    <div
      className="mt-3 space-y-1 pt-2.5"
      style={{ borderTop: `1px solid ${C.line}` }}
      aria-label="Live flight preview"
      data-preview-status={preview.status}
      data-preview-warning={previewWarning ? previewWarning.badge : undefined}
    >
      <div className="flex items-baseline justify-between gap-2">
        <span style={{ color: C.muted }}>Live estimate <span style={{ color: C.dim }}>· not committed{runLabel ? ` (Δ vs ${runLabel})` : ''}</span></span>
        <span
          className="text-[10px]"
          style={{ color: preview.status === 'error' ? C.bad : previewWarning && !updating ? previewWarning.tone : C.dim }}
          role="status"
        >
          {sizing ? 'updates on release' : preview.status === 'error' ? 'failed' : updating ? 'updating…' : preview.status === 'ready' ? (previewWarning ? previewWarning.badge : 'live') : ''}
        </span>
      </div>
      {calibration && <div><DragCalibrationChip calibration={calibration} compact /></div>}
      {candidate && <div className="text-[10.5px]" style={{ color: C.warn }}>Preview is refused for the selected candidate model; the committed candidate result is in Flight.</div>}
      {previewWarning && (
        <div role="alert" data-preview-warning-banner className="text-[10.5px]" style={{ color: previewWarning.tone }}>
          {previewWarning.text}
        </div>
      )}
      {(preview.status === 'invalid' || preview.status === 'unavailable' || preview.status === 'error') && (
        <div className="text-[10.5px]" style={{ color: preview.status === 'error' ? C.bad : C.dim }}>{preview.message}</div>
      )}
      <div style={{ opacity: updating && r ? 0.6 : 1 }}>
        <Row label="Apogee" value={r?.apogeeAltitude ?? null} kind="dist" was={run?.apogee.value} />
        <Row label="Max Mach" value={r?.maxMach ?? null} kind="mach" was={run?.maxMach.value} digits={2} />
        <Row label="Rail exit" value={r?.railExitVelocity ?? null} kind="speed" was={run?.railExitSpeed.value}
          warn={r !== null && r.railExitVelocity < RAIL_EXIT_GATE} title={`Engine gate: at least ${RAIL_EXIT_GATE} m/s off the rail`} />
        <Row label="Descent" value={r && r.touchdownNominal ? touchdownDescentRate(r) : null} kind="speed" was={run?.landingNominal ? (run.descentRate ?? run.landingSpeed).value : undefined}
          warn={r !== null && r.touchdownNominal && touchdownDescentRate(r) > LANDING_SPEED_GATE} title={`Tripoli Level 1 certification limit: at most ${LANDING_SPEED_GATE} m/s (35 ft/s) at touchdown`} />
        <Row label="Drift" value={r?.landingDistance ?? null} kind="dist" was={run?.drift.value} />
      </div>
      <Row label="Thrust : weight" value={tw?.average ?? null} kind="ratio" digits={1} warn={tw !== null && tw.average < MIN_THRUST_TO_WEIGHT}
        title={`Average thrust over liftoff weight (${tw ? tw.liftoffMassKg.toFixed(2) : '—'} kg with the loaded motor). ${MIN_THRUST_TO_WEIGHT}:1 is the common minimum.`} />
      {flutter && (
        <Row label="Flutter margin" value={flutterRatio} kind="ratio" digits={2} warn={flutterRatio !== null && flutterRatio < FLUTTER_GATE}
          title={`Sea-level flutter speed of ${flutter.finName} (${flutter.flutterSpeed.toFixed(0)} m/s) over the preview's peak speed; conservative because flutter speed rises with altitude. Gate: ${FLUTTER_GATE}×.`} />
      )}
    </div>
  );
}
