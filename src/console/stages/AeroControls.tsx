import { useEffect, useState } from 'react';
import { fetchEffectiveAeroCurves } from './useAeroSweep';
import { aeroConfidence } from '../data/adapter';
import { useWS } from '../store';
import { usePreviewDesign, useStabilityOf } from '../hooks';
import { C } from '../kit/theme';
import { FieldRow, NumberField, SelectField } from '../kit/Fields';
import { Checkbox } from '../kit/Controls';
import { InfoPopover } from '../kit/InfoPopover';
import { SURFACE_FINISH_NAMES, type TransonicBoattailModel } from '../../core/types';
import { CANDIDATE_REFUSAL } from '../../application/candidate';
import { isCandidateFlightModel, resolveFlightModel } from '../../application/flightModel';
import { AERO_MODEL_VERSION, aeroModelDefect, type AeroModelSelection } from '../../application/aeroModel';
import { builtUpDragRefusalText } from '../data/builtUpDrag';
import { backPressureNozzleActive, effectiveFlightDragSource, nozzleInFlightDomain, NOZZLE_FLIGHT_EXIT_MAX_M } from '../../application/caseResolver';
import { useProjectStore } from '../../state/project';
import { useSessionStore } from '../../state/session';
import { AeroModelProvenanceButton } from '../evidence/AeroModelProvenance';
import { BLIND_VALIDATED_MACH_MAX, DEV_EMPIRICAL_MACH_MAX } from '../evidenceClaims';
import { saveProjectTo } from '../../io/files';
import {
  aeroSweepCsvFilename,
  formatAeroSweepCsv,
  summaryMachRows,
  type AeroSweepPoint,
} from './aeroSweep';
import { AeroSweepCharts } from './AeroSweepCharts';

type CoefficientRow = AeroSweepPoint;

/** The current hybrid: built-up method plus the legacy drag override. */
const BETA_SELECTION: AeroModelSelection = Object.freeze({
  modelId: 'aero-buildup',
  modelVersion: AERO_MODEL_VERSION,
  terms: Object.freeze({ transonic: 'legacy' as const }),
});

/** `charts` is off where the same curves are already shown beside this. */
export function AeroControls({ charts = true }: { charts?: boolean } = {}) {
  const design = usePreviewDesign();
  const vehicle = design.vehicle;
  const aeroModel = design.aeroModel;
  const defect = aeroModel === undefined ? null : aeroModelDefect(aeroModel);
  const commitStructural = useProjectStore((s) => s.commitStructural);
  // K3: a project whose drag calibration is ACTIVE (its scale rides every run) and which made no drag
  // choice flies the legacy tables the scale was fitted on (the design's vehicle already says so); the
  // line below explains why. A retained inactive artifact is history and changes nothing here.
  const holdsCalibration = design.dragCalibration !== undefined;
  const storedDragChoice = useProjectStore((s) => s.project.vehicle.flightDragSource);
  const candidateSelected = useWS((s) => isCandidateFlightModel(resolveFlightModel(s.design.flightModel)));
  const stability = useStabilityOf(vehicle, aeroModel);
  const cpSupported = stability.breakdown !== null && Number.isFinite(stability.breakdown.cp.value);
  const [preview, setPreview] = useState<{
    vehicle: typeof vehicle;
    rows: CoefficientRow[];
    sweep: CoefficientRow[];
    reason: string;
    breakdownUnavailable: boolean;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [exportStatus, setExportStatus] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const previewStale = preview !== null && preview.vehicle !== vehicle;
  useEffect(() => {
    let live = true;
    setError(null);
    if (candidateSelected) {
      setPreview(null);
      setError(CANDIDATE_REFUSAL.legacyAero);
      return () => { live = false; };
    }
    if (defect !== null) {
      setPreview(null);
      setError(defect);
      return () => { live = false; };
    }
    // Sliders update the staged design on every step; coalesce a burst so the
    // engine is not asked for a curve per pixel while the table stays live.
    const timer = setTimeout(() => {
      void (async () => {
        try {
          const [off, on] = await fetchEffectiveAeroCurves(vehicle, aeroModel);
          const rows: CoefficientRow[] = off.dragCurves.map((p, i) => ({ mach: p.mach, off: p.totalCd, on: on.dragCurves[i]?.totalCd, cp: p.cp }));
          if (rows.some((row) => ![row.mach, row.off, row.on, row.cp].every(Number.isFinite))) throw new Error('The engine returned incomplete coefficients.');
          if (live) setPreview({
            vehicle,
            rows: summaryMachRows(rows),
            sweep: rows,
            reason: aeroConfidence(undefined, aeroModel).reason,
            breakdownUnavailable: off.breakdownUnavailable === true || on.breakdownUnavailable === true,
          });
        } catch (err) {
          if (live) setError(err instanceof Error ? err.message : String(err));
        }
      })();
    }, 120);
    return () => { live = false; clearTimeout(timer); };
  }, [vehicle, candidateSelected, aeroModel, defect]);
  const setBetaModel = (on: boolean): void => {
    commitStructural(on ? 'Enable built-up aero model (hybrid beta)' : 'Use legacy aero model', (project) => {
      if (!on) {
        // One undo entry: turning the model off also clears the flight-drag
        // opt-in, so a document can never carry a flag with no model behind it.
        const { aeroModel: _removed, ...rest } = project;
        const vehicle = { ...rest.vehicle };
        // An explicit 'legacy' choice is not an opt-in and survives.
        if (vehicle.flightDragSource === 'calibrated') delete vehicle.flightDragSource;
        return { ...rest, vehicle };
      }
      return { ...project, aeroModel: BETA_SELECTION };
    });
  };
  const setVehicle = (
    label: string,
    patch: {
      surfaceFinish?: string;
      forceTurbulentFlow?: boolean;
      nozzleExitDiameter?: number;
      nozzleBackPressureThrust?: boolean;
      flightDragSource?: 'calibrated' | 'legacy';
      transonicBoattailModel?: TransonicBoattailModel;
    },
  ): void => {
    commitStructural(label, (project) => ({ ...project, vehicle: { ...project.vehicle, ...patch } }));
  };
  // The flight-drag opt-in is a pair with the built-up model: show it when the
  // model is selected, or when a loaded document already carries the flag (so
  // it can always be seen and cleared). With neither, the Aero stage shows
  // nothing new for this input.
  const builtUpFlightDrag = effectiveFlightDragSource(vehicle) !== undefined;
  // K3: built-up drag is the default, so the choice is always shown (it is how
  // a team picks the legacy tables). Only the old explicit opt-in still needs
  // the beta aero-model selection.
  const showFlightDrag = true;
  const flightDragRefusal = vehicle.flightDragSource === 'calibrated' ? builtUpDragRefusalText(aeroModel) : null;
  // The built-up default carries a declared nozzle exit by itself (spec Amendment 4); only then can the
  // back-pressure box be in the automatic state.
  const nozzleAuto = vehicle.flightDragSource === undefined && nozzleInFlightDomain(vehicle);
  // Milestone 0: one default model. The legacy/hybrid toggles are research
  // tools, shown only with research options on or when this project already
  // carries a non-default choice (so a loaded choice can always be seen and
  // cleared).
  const researchMode = useSessionStore((st) => st.researchMode);
  const showModelToggles = researchMode || aeroModel !== undefined || storedDragChoice !== undefined || holdsCalibration || defect !== null;
  const exportAeroCsv = async (): Promise<void> => {
    if (!preview || preview.sweep.length === 0) return;
    setExportStatus(null);
    try {
      const csv = formatAeroSweepCsv(preview.sweep, { cpSupported });
      const res = await saveProjectTo(aeroSweepCsvFilename(vehicle.name), csv, 'text/csv');
      if (res.via !== 'cancelled') {
        setExportStatus({ kind: 'ok', text: `Exported ${preview.sweep.length} Mach rows to ${res.name ?? aeroSweepCsvFilename(vehicle.name)}.` });
      }
    } catch (err) {
      setExportStatus({ kind: 'err', text: err instanceof Error ? err.message : String(err) });
    }
  };
  return <div className="p-4">
    <section className="mb-4" aria-label="Vehicle aero inputs">
      <div className="mb-1 text-[10.5px] tracking-[0.12em] uppercase" style={{ color: C.dim }}>Vehicle aero inputs</div>
      <FieldRow label="Surface finish" hint="Surface roughness for skin friction (default: smooth).">
        <SelectField
          value={vehicle.surfaceFinish ?? ''}
          width={310}
          ariaLabel="Surface finish"
          onChange={(value) => setVehicle(
            value === '' ? 'Clear vehicle surface finish' : 'Set vehicle surface finish',
            { surfaceFinish: value === '' ? undefined : value },
          )}
          options={[
            { value: '', label: 'Method default (smooth, zero roughness)' },
            ...SURFACE_FINISH_NAMES.map((name) => ({ value: name, label: name })),
          ]}
        />
      </FieldRow>
      <FieldRow label="Force turbulent flow" hint="Force a turbulent boundary layer (default: laminar).">
        <Checkbox
          ariaLabel="Force turbulent flow"
          checked={vehicle.forceTurbulentFlow === true}
          onChange={(checked) => setVehicle(
            checked ? 'Force turbulent flow' : 'Clear forced turbulent flow',
            { forceTurbulentFlow: checked ? true : undefined },
          )}
        />
      </FieldRow>
      <FieldRow
        label="Transonic & boattail model"
        hint="Astraea 1.1 uses SU2 transonic S-curve (M 0.80–1.05), subsonic steep-boattail separation drag, and Ackeret boattail wave drag (M ≥ 1.05). Classic keeps the legacy ramp."
        below={
          <p className="text-[11px]" style={{ color: C.dim }} data-aero-model-caption="true">
            Differs on steep boattails subsonically, M 0.80–1.05 transonic &amp; M ≥ 1.05 boattail
          </p>
        }
      >
        <SelectField
          value={vehicle.transonicBoattailModel === 'classic_oracle' ? 'classic_oracle' : 'rans_matrix_a'}
          width={310}
          ariaLabel="Transonic and boattail model"
          onChange={(value) => setVehicle(
            value === 'classic_oracle'
              ? 'Use Classic Rogers/RASAero transonic & boattail parity'
              : 'Use Astraea 1.1 RANS-calibrated transonic & boattail model',
            { transonicBoattailModel: value === 'classic_oracle' ? 'classic_oracle' : undefined },
          )}
          options={[
            { value: 'rans_matrix_a', label: 'Astraea 1.1 RANS-calibrated' },
            { value: 'classic_oracle', label: 'Classic Rogers/RASAero parity' },
          ]}
        />
      </FieldRow>
      <FieldRow label="Nozzle exit diameter" hint="Sustainer nozzle exit diameter (≤ aft body diameter, sea-level thrust curve).">
        {vehicle.nozzleExitDiameter === undefined
          ? <button
              aria-label="Add nozzle exit diameter"
              onClick={() => setVehicle('Set nozzle exit diameter', { nozzleExitDiameter: 0.018 })}
              className="rounded px-2 py-1 text-[11.5px] hover:bg-white/5"
              style={{ border: `1px solid ${C.line}`, color: C.muted }}
            >Add</button>
          : <span className="flex items-center gap-1">
              <NumberField
                value={vehicle.nozzleExitDiameter}
                kind="len"
                min={0.0005}
                max={1}
                onChange={(value) => setVehicle('Set nozzle exit diameter', { nozzleExitDiameter: value })}
              />
              <button
                aria-label="Clear nozzle exit diameter"
                onClick={() => setVehicle('Clear nozzle exit diameter', { nozzleExitDiameter: undefined, nozzleBackPressureThrust: undefined })}
                className="text-[11px]"
                style={{ color: C.dim }}
                title="Use the method default"
              >×</button>
            </span>}
      </FieldRow>
      <FieldRow
        label="Nozzle back-pressure thrust"
        hint={vehicle.nozzleExitDiameter === undefined
          ? 'Set a nozzle exit diameter above first.'
          : 'Adds (101,325 Pa − ambient) × nozzle exit area during burn.'
            + (nozzleAuto ? ' On by default with built-up drag.' : '')}
      >
        <Checkbox
          ariaLabel="Nozzle back-pressure thrust"
          disabled={vehicle.nozzleExitDiameter === undefined}
          // The state a flight really flies: the automatic default counts as on.
          checked={backPressureNozzleActive(vehicle)}
          onChange={(checked) => setVehicle(
            checked ? 'Use nozzle back-pressure thrust' : (nozzleAuto ? 'Turn off nozzle back-pressure thrust' : 'Clear nozzle back-pressure thrust'),
            // Under the built-up default the field is the automatic state: unticking writes the explicit
            // off (false), ticking again returns to the automatic default (absent). Under an explicit drag
            // choice (or a held calibration) the old rule stays: ticked is true, unticked is absent.
            nozzleAuto
              ? { nozzleBackPressureThrust: checked ? undefined : false }
              : { nozzleBackPressureThrust: checked ? true : undefined },
          )}
        />
      </FieldRow>
      {vehicle.nozzleExitDiameter !== undefined && vehicle.nozzleExitDiameter > NOZZLE_FLIGHT_EXIT_MAX_M && storedDragChoice === undefined && (
        <p className="mt-1 text-[11px]" style={{ color: C.dim }} data-nozzle-out-of-domain="true">
          This nozzle exit is above the {NOZZLE_FLIGHT_EXIT_MAX_M} m flight limit, so it is not sent as back-pressure thrust; it still sets the drag method&apos;s nozzle term.
        </p>
      )}
    </section>
    {!showModelToggles && (
      <div className="mb-3 flex flex-wrap items-center gap-1.5 text-[11.5px]" style={{ color: C.muted }} data-aero-default-model="true">
        <span>
          Built-up drag at every Mach with Barrowman CP. Tables extend to Mach 6.0; blind flight validation ≤ M {BLIND_VALIDATED_MACH_MAX.toFixed(2)}, dev empirical scope ≤ M {DEV_EMPIRICAL_MACH_MAX.toFixed(2)}.
        </span>
        <InfoPopover title="Aero model scope" label="Aero model details">
          <p>The table below previews slender-body coefficients used for stability. Unsupported shapes fall back to slender-body drag tables, which the run result reports.</p>
          <p>
            Dev empirical scope ends at M {DEV_EMPIRICAL_MACH_MAX.toFixed(2)} (blind flight validation ends at M {BLIND_VALIDATED_MACH_MAX.toFixed(2)}).{' '}
            {vehicle.transonicBoattailModel === 'classic_oracle'
              ? 'Classic parity carries a known 13–15% high-apogee bias on transonic Mach 0.9–1.2 designs with large fins near a boattail.'
              : 'Astraea 1.1 RANS-calibrated replaces the legacy transonic/boattail ramp to mitigate transonic boattail bias.'}
          </p>
        </InfoPopover>
      </div>
    )}
    {showModelToggles && <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
      <Checkbox
        checked={aeroModel !== undefined}
        disabled={candidateSelected}
        onChange={setBetaModel}
        className="text-[12px]"
        style={{ color: C.muted }}
      >
        Research: built-up panels (hybrid)
      </Checkbox>
      {showFlightDrag && (
        <Checkbox
          checked={builtUpFlightDrag}
          ariaLabel="Use built-up drag in flights"
          onChange={(checked) => setVehicle(
            checked ? 'Use built-up flight drag' : 'Use legacy flight drag',
            // Checked is the default (no field); unchecked is the explicit legacy choice. While a drag
            // calibration is held, no field means legacy, so choosing built-up is the explicit opt-in.
            { flightDragSource: checked ? (holdsCalibration ? 'calibrated' : undefined) : 'legacy' },
          )}
          className="text-[12px]"
          style={{ color: C.muted }}
        >
          Use built-up drag in flights (default)
        </Checkbox>
      )}
      {holdsCalibration && storedDragChoice === undefined && (
        <span className="basis-full text-[11px]" style={{ color: C.dim }} data-drag-calibration-legacy="true">
          Flying legacy drag while calibration is active. Tick built-up drag above or remove the calibration to switch.
        </span>
      )}
      {flightDragRefusal !== null && (
        <p role="alert" className="basis-full text-[11.5px]" style={{ color: C.warn }} data-built-up-drag-refusal="true">
          {flightDragRefusal}
        </p>
      )}
      <div className="flex basis-full items-center gap-1.5 text-[11px]" style={{ color: C.dim }}>
        <span>Built-up flight drag applies at every Mach; lift and stability stay legacy.</span>
        <InfoPopover title="Research aero options" label="Research aero model details">
          <p>Unsupported shapes fall back to legacy drag and report so in the run result. Hybrid mode overrides drag with legacy tables across Mach 0.80–1.20 (no component breakdown in that band).</p>
          <p>Unset inputs use method defaults (smooth surface, laminar flow, no rail hardware). Airfoil fins map to Subsonic NACA unless specified.</p>
        </InfoPopover>
      </div>
      {aeroModel !== undefined && (
        <p className="flex items-center gap-2 text-[11.5px]" style={{ color: C.muted }}>
          <span>
            Model: {aeroModel.modelId} {aeroModel.modelVersion} (hybrid)
            {preview?.breakdownUnavailable === true ? ' · component breakdown unavailable inside the band' : ''}
          </span>
          <AeroModelProvenanceButton />
        </p>
      )}
      {defect !== null && (
        <div className="basis-full" role="alert">
          <p className="text-[11.5px]" style={{ color: C.bad }}>{defect}</p>
          <div className="mt-1 flex gap-2">
            <button className="rounded px-2 py-1 text-[11px]" style={{ border: `1px solid ${C.line}` }} onClick={() => setBetaModel(true)}>
              Use the current hybrid model
            </button>
            <button className="rounded px-2 py-1 text-[11px]" style={{ border: `1px solid ${C.line}` }} onClick={() => setBetaModel(false)}>
              Use the legacy aero model
            </button>
          </div>
        </div>
      )}
    </div>}
    <div className="space-y-2">
      {aeroModel !== undefined && (
        <p className="text-[11.5px] leading-relaxed" style={{ color: C.muted }}>
          Hybrid preview: {aeroModel.modelId} {aeroModel.modelVersion} with legacy drag override in Mach 0.80–1.20.
        </p>
      )}
      <div className="overflow-auto">
        {error ? <p role="alert" style={{ color: C.bad }}>Aero preview unavailable: {error}</p> : preview ? <div aria-busy={previewStale} data-aero-preview={previewStale ? 'updating' : 'current'}>
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <p className="text-[11.5px]" role={previewStale ? 'status' : undefined} style={{ color: previewStale ? C.changed : C.muted }}>
              {previewStale ? 'Updating coefficients for the current geometry…' : preview.reason}
            </p>
            <button
              type="button"
              onClick={() => void exportAeroCsv()}
              disabled={previewStale || preview.sweep.length === 0}
              className="rounded px-2.5 py-1 text-[11.5px] hover:bg-white/5 disabled:opacity-50"
              style={{ border: `1px solid ${C.lineStrong}`, color: C.fg }}
            >
              Export aero CSV
            </button>
          </div>
          {exportStatus && (
            <p
              className="mb-2 text-[11px]"
              role={exportStatus.kind === 'err' ? 'alert' : 'status'}
              style={{ color: exportStatus.kind === 'err' ? C.bad : C.ok }}
            >
              {exportStatus.text}
            </p>
          )}
          {!cpSupported && <p className="mb-2 text-[11.5px]" style={{ color: C.unknown }}>CP unavailable: {stability.breakdown?.cp.reason ?? stability.error ?? 'Geometry CP support has not been established.'}</p>}
          {charts && <AeroSweepCharts points={preview.sweep} cpSupported={cpSupported} stale={previewStale} />}
          <table aria-label="Aerodynamic coefficient preview" className="mt-3 w-full text-left text-[12px]" style={{ opacity: previewStale ? 0.5 : 1 }}>
            <caption className="mb-2 text-left text-[11px]" style={{ color: C.dim }}>{previewStale ? 'Updating…' : 'Sea-level standard day; in-flight Cd also varies with altitude.'}</caption>
            <thead><tr>{['Mach', 'Cd off', 'Cd on', 'CP mm'].map((label) => <th key={label} className="p-2">{label}</th>)}</tr></thead>
            <tbody>{preview.rows.map((row) => <tr key={row.mach} className="font-geist-mono"><td className="p-2">{row.mach.toFixed(2)}</td><td className="p-2">{row.off.toFixed(3)}</td><td className="p-2">{row.on.toFixed(3)}</td><td className="p-2">{cpSupported ? (row.cp * 1000).toFixed(0) : 'N/A'}</td></tr>)}</tbody>
          </table>
        </div> : <p role="status" style={{ color: C.dim }}>Loading native coefficients…</p>}
      </div>
    </div>
  </div>;
}
