/**
 * Astraea compute bridge -- the ONLY runtime engine path.
 *
 * Studios call these functions; they forward to the Rust engine
 * (`crates/astraea-engine`) compiled to WebAssembly and run in background
 * workers (`src/engine`). The website and the desktop shell take this same
 * path, so both compute identical results. The TS `src/` engines are a
 * read-only oracle for parity values, never a runtime path -- there is no TS
 * fallback and no routing flag.
 *
 * Without WebAssembly/Worker support (plain Node, jsdom) every call fails
 * closed with a clear message, so a missing engine can never silently return
 * zero-mass or zero-aero data.
 *
 * Coarse-grained calls only: run_ensemble, run_ensemble_chunk, simulate_flight,
 * solve_chamber, nozzle_performance, ingredient_library,
 * propellant_performance, stability, aero_curves, aggregate_mass. Never
 * per-step serialization. `simulate_flight` is the one bounded exception: the
 * engine returns ONE display telemetry series (<= 5000 decimated points)
 * alongside the coarse metrics, which this bridge forwards unchanged.
 */
import type { RocketVehicle, StabilityAnalysis } from '../core/types';
import type { AeroModelSelection } from '../application/aeroModel';
import type { MotorSpec } from '../propulsion/motorDatabase';
import type { SixDofOptions, SixDofSimulationResult } from '../sim/sixDofSimulator';
import type { MonteCarloSimInput, PerturbationSigmas, DispersionResult, SamplingVersion } from '../sim/monteCarlo';
import type { ClassifiedDispersionResult, MonteCarloChunkResult, StagedClassifiedDispersionResult } from '../sim/monteCarlo';
import type { ApcpEquilibrium } from '../propulsion/nozzleChemistry';
import type { AeroCurveResult } from '../aero/transonicAero';
import type { VehicleMassRollup } from '../core/mass';
import { assertVehicleRunOptions, dispatchVehicle, flightRunOptions } from '../application/caseResolver';
import { flightAdmissionRefusal } from '../application/flightAdmission';
import { engineInvoke, engineInvokeRecorded, type EngineInvoke, type Lane, type RecordedEngineResult } from '../engine';
import { parseMomentArmHistory } from '../application/momentArmHistory';
import { qualifyGeometryStability } from '../aero/geometryCpSupport';
import type { CandidateInvocation } from '../application/candidate';
import { motorDto, vehicleDto } from './dto';

export { motorDto, vehicleDto } from './dto';

function getInvoke(): EngineInvoke {
  return engineInvoke;
}

/**
 * Central run layer: every flight and every ensemble run derives its
 * launch-site inputs from the vehicle (`flightRunOptions`), so ANY caller --
 * studios, Console, copilot, workbench -- gets the same site without repeating
 * the derivation. A caller may restate a derived value (identical values are
 * allowed), but a contradictory one is a fail-closed error: the vehicle --
 * not the call site -- decides the altitude.
 */
function deriveRunOptions(
  runLabel: string,
  vehicle: RocketVehicle,
  options: SixDofOptions,
): SixDofOptions {
  // `vehicle` is the dispatch vehicle: every entry point resolves it ONCE with `dispatchVehicle`
  // (K3: a drag-calibration scale rides the dispatch and the vehicle made no explicit drag choice,
  // so the legacy tables fly) and reuses that same vehicle for admission and the request.
  const derived = flightRunOptions(vehicle);
  assertVehicleRunOptions(runLabel, vehicle, options);
  return { ...options, ...derived };
}

/**
 * Last-gate admission for every committed flight and ensemble dispatch. The
 * refusal text is the shared one from `application/flightAdmission`, so the
 * bridge and the Console store cannot disagree about the pairing.
 */
function assertCommittedAdmission(
  vehicle: RocketVehicle,
  aeroModel: AeroModelSelection | undefined,
): void {
  const refusal = flightAdmissionRefusal(vehicle, aeroModel);
  if (refusal !== null) throw new Error(refusal);
}

/** Full 6-DOF flight via the Rust core (only path). */
export async function simulateFlight(
  vehicle: RocketVehicle,
  motor: MotorSpec,
  options: SixDofOptions = {},
  aeroModel?: AeroModelSelection,
): Promise<SixDofSimulationResult> {
  return (await simulateFlightRecorded(vehicle, motor, options, undefined, aeroModel)).value;
}

/**
 * Flight plus the identity captured by its actual invocation.
 *
 * Committed-flight admission: the selection × opt-in pairing is the shared
 * `flightAdmissionRefusal` rule (the same one the Console store checks before
 * archiving). A vehicle that carries the built-up flight drag needs a usable
 * built-up selection; a selection without the opt-in keeps the panels-only
 * refusal. The engine's own axialDrag line names the drag source it actually
 * used (including a refusal). `aeroModel` is an app-side admission input only
 * and is never placed in the wire options.
 */
export async function simulateFlightRecorded(
  vehicle: RocketVehicle, motor: MotorSpec, options: SixDofOptions = {},
  reportMomentArmHistory?: boolean,
  aeroModel?: AeroModelSelection,
  signal?: AbortSignal,
): Promise<RecordedEngineResult<SixDofSimulationResult>> {
  if (reportMomentArmHistory !== undefined && typeof reportMomentArmHistory !== 'boolean') {
    throw new Error('simulateFlight: reportMomentArmHistory must be boolean when present');
  }
  // Resolved once: the admission rule, the request and (via `dispatchVehicle` in the adapter) the
  // recorded metadata all use this same vehicle.
  const flown = dispatchVehicle(vehicle, options);
  assertCommittedAdmission(flown, aeroModel);
  const recorded = await engineInvokeRecorded<SixDofSimulationResult>('simulate_flight', {
    vehicle: vehicleDto(flown),
    motor: motorDto(motor),
    options: deriveRunOptions('simulateFlight', flown, options),
    ...(reportMomentArmHistory === undefined ? {} : { reportMomentArmHistory }),
  }, { signal });
  const hasHistory = Object.hasOwn(recorded.value, 'momentArmHistory');
  if (hasHistory !== (reportMomentArmHistory === true)) {
    throw new Error('simulateFlight: requested momentArmHistory missing or unrequested history returned');
  }
  if (!hasHistory) return recorded;
  return { ...recorded, value: { ...recorded.value,
    momentArmHistory: parseMomentArmHistory(recorded.value.momentArmHistory) } };
}

/** Optional recovery configuration for a jettisoned booster stage. */
export interface BoosterRecoverySpec {
  drogue?: { diameter: number; cd: number };
  mainChute?: { diameter: number; cd: number };
  /** Independent booster main-chute deployment altitude AGL (m). */
  mainDeployAltitudeAGL?: number;
  dryMassOverride?: number;
  refDiameterOverride?: number;
  /** Booster physical airframe length (m) for broadside tumbling drag. */
  lengthOverride?: number;
}

/** One stage of a serial staged flight (coverage-10pct R8). */
export interface StagedFlightStage {
  /** The vehicle that flies while this stage is active (stage 1 = the whole stack). */
  vehicle: RocketVehicle;
  motor: MotorSpec;
  /** From this stage becoming active to its motor's ignition, s. */
  ignitionDelayS?: number;
  /** From this stage's burnout to separation, s (ignored for the last stage). */
  separationDelayS?: number;
  /** Opt-in upper-stage ignition tilt lockout (zenith angle from vertical, degrees). */
  maxIgnitionTiltDeg?: number;
  /** Optional separated booster recovery / mass metadata for lower stages. */
  boosterRecovery?: BoosterRecoverySpec;
  /** Per-stage nozzle exit diameter (m) for altitude back-pressure thrust gain. */
  nozzleExitDiameter?: number;
  /** Per-stage static-test reference ambient pressure (Pa, default 101325 Pa). */
  thrustReferencePressurePa?: number;
}

/**
 * Serial staged flight in the production engine. Run options derive from the
 * first stage's vehicle (launch site, drag choice); every stage is projected
 * with the same vehicle/motor DTOs as a single-stage flight.
 */
export async function simulateStagedFlight(
  stages: readonly StagedFlightStage[], options: SixDofOptions = {},
): Promise<SixDofSimulationResult> {
  return (await simulateStagedFlightRecorded(stages, options)).value;
}

/** The staged flight plus the identity captured by its actual invocation. */
export async function simulateStagedFlightRecorded(
  stages: readonly StagedFlightStage[], options: SixDofOptions = {}, signal?: AbortSignal,
): Promise<RecordedEngineResult<SixDofSimulationResult>> {
  if (stages.length === 0) throw new Error('simulateStagedFlight: at least one stage is required');
  const first = dispatchVehicle(stages[0].vehicle, options);
  const recorded = await engineInvokeRecorded<SixDofSimulationResult>('simulate_staged_flight', {
    stages: stages.map((st) => ({
      vehicle: vehicleDto(dispatchVehicle(st.vehicle, options)),
      motor: motorDto(st.motor),
      ignitionDelayS: st.ignitionDelayS ?? 0,
      separationDelayS: st.separationDelayS ?? 0,
      ...(st.maxIgnitionTiltDeg === undefined ? {} : { maxIgnitionTiltDeg: st.maxIgnitionTiltDeg }),
      ...(st.boosterRecovery === undefined ? {} : { boosterRecovery: st.boosterRecovery }),
      ...(st.nozzleExitDiameter === undefined ? {} : { nozzleExitDiameter: st.nozzleExitDiameter }),
      ...(st.thrustReferencePressurePa === undefined ? {} : { thrustReferencePressurePa: st.thrustReferencePressurePa }),
    })),
    options: deriveRunOptions('simulateStagedFlight', first, options),
  }, { signal });
  return recorded;
}

/**
 * Explicit candidate invocation (untagged request or the E1 profile envelope)
 * plus the invocation-bound executable identity.
 */
export async function simulateCandidateRecorded(
  request: CandidateInvocation,
  signal?: AbortSignal,
): Promise<RecordedEngineResult<unknown>> {
  return engineInvokeRecorded<unknown>('simulate_candidate', { request }, { lane: 'interactive', signal });
}

/**
 * The same flight as `simulateFlight`, without the display telemetry: the
 * live preview's call. Interactive lane; `signal` cancels a superseded one.
 * The preview is deliberately **ungated** by the selection × opt-in admission
 * rule (it never had an aero-model gate), so it keeps showing the vehicle's
 * derived physics while the committed run may still refuse pre-run.
 */
export async function previewFlight(
  vehicle: RocketVehicle,
  motor: MotorSpec,
  options: SixDofOptions = {},
  signal?: AbortSignal,
  lane: Lane = 'interactive',
): Promise<SixDofSimulationResult> {
  const flown = dispatchVehicle(vehicle, options);
  return getInvoke()<SixDofSimulationResult>(
    'flight_summary',
    {
      vehicle: vehicleDto(flown),
      motor: motorDto(motor),
      options: deriveRunOptions('previewFlight', flown, options),
    },
    { lane, signal },
  );
}

/** Monte Carlo dispersion ensemble via the Rust core (only path). */
export async function runEnsemble(
  baseInput: MonteCarloSimInput,
  perturbations: PerturbationSigmas,
  nRuns: number,
  seed: number,
  version: SamplingVersion = 'legacy-sequential-v1',
  aeroModel?: AeroModelSelection,
): Promise<DispersionResult> {
  const flown = dispatchVehicle(baseInput.vehicle, baseInput.options);
  assertCommittedAdmission(flown, aeroModel);
  return getInvoke()<DispersionResult>('run_ensemble', {
    req: {
      vehicle: vehicleDto(flown),
      motor: motorDto(baseInput.motor),
      options: deriveRunOptions('runEnsemble', flown, baseInput.options),
      sigmas: perturbations,
      nRuns,
      seed,
      version,
    },
  }, { lane: 'batch' });
}

/**
 * Classified whole-ensemble result from the separate engine entry point. The
 * legacy `runEnsemble` contract above is unchanged, including its all-failed
 * error; this path returns the complete ledger even when no run is eligible.
 */
export async function runEnsembleClassified(
  baseInput: MonteCarloSimInput,
  perturbations: PerturbationSigmas,
  nRuns: number,
  seed: number,
  version: SamplingVersion = 'legacy-sequential-v1',
  aeroModel?: AeroModelSelection,
): Promise<ClassifiedDispersionResult> {
  const flown = dispatchVehicle(baseInput.vehicle, baseInput.options);
  assertCommittedAdmission(flown, aeroModel);
  return getInvoke()<ClassifiedDispersionResult>('run_ensemble_classified', {
    req: {
      vehicle: vehicleDto(flown),
      motor: motorDto(baseInput.motor),
      options: deriveRunOptions('runEnsembleClassified', flown, baseInput.options),
      sigmas: perturbations,
      nRuns,
      seed,
      version,
    },
  }, { lane: 'batch' });
}

/**
 * Dual-stage classified Monte Carlo dispersion ensemble (Astraea 2.2 Wave 2).
 * Returns complete sustainer outcome accounting, independent booster landings &
 * statistics, lockout count, and conditional off-nominal branch labeling.
 */
export async function runStagedEnsembleClassified(
  stages: readonly StagedFlightStage[],
  options: SixDofOptions,
  perturbations: PerturbationSigmas,
  nRuns: number,
  seed: number,
  version: SamplingVersion = 'per-run-v2',
): Promise<StagedClassifiedDispersionResult> {
  if (stages.length === 0) throw new Error('runStagedEnsembleClassified: at least one stage is required');
  const first = dispatchVehicle(stages[0].vehicle, options);
  return getInvoke()<StagedClassifiedDispersionResult>('run_staged_ensemble_classified', {
    req: {
      stages: stages.map((st) => ({
        vehicle: vehicleDto(dispatchVehicle(st.vehicle, options)),
        motor: motorDto(st.motor),
        ignitionDelayS: st.ignitionDelayS ?? 0,
        separationDelayS: st.separationDelayS ?? 0,
        ...(st.maxIgnitionTiltDeg === undefined ? {} : { maxIgnitionTiltDeg: st.maxIgnitionTiltDeg }),
        ...(st.boosterRecovery === undefined ? {} : { boosterRecovery: st.boosterRecovery }),
        ...(st.nozzleExitDiameter === undefined ? {} : { nozzleExitDiameter: st.nozzleExitDiameter }),
        ...(st.thrustReferencePressurePa === undefined ? {} : { thrustReferencePressurePa: st.thrustReferencePressurePa }),
      })),
      options: deriveRunOptions('runStagedEnsembleClassified', first, options),
      sigmas: perturbations,
      nRuns,
      seed,
      version,
    },
  }, { lane: 'batch' });
}

/**
 * One absolute run range of a `per-run-v2` ensemble (S5 background host).
 *
 * A chunk is bit-identical to the same range inside `runEnsemble`, so a host
 * may partition an ensemble to report progress and stop early on cancel
 * without changing the numbers a completed run would produce. The native
 * command refuses `legacy-sequential-v1`, whose RNG stream is order-dependent.
 */
export async function runEnsembleChunk(
  baseInput: MonteCarloSimInput,
  perturbations: PerturbationSigmas,
  nRuns: number,
  seed: number,
  runStart: number,
  runEnd: number,
  version: SamplingVersion = 'per-run-v2',
  signal?: AbortSignal,
  aeroModel?: AeroModelSelection,
): Promise<MonteCarloChunkResult> {
  return (await runEnsembleChunkRecorded(baseInput, perturbations, nRuns, seed, runStart, runEnd, version, signal, aeroModel)).value;
}

/** Chunk plus invocation-bound identity; cancellation stays in the pool. */
export async function runEnsembleChunkRecorded(
  baseInput: MonteCarloSimInput, perturbations: PerturbationSigmas, nRuns: number, seed: number,
  runStart: number, runEnd: number, version: SamplingVersion = 'per-run-v2', signal?: AbortSignal,
  aeroModel?: AeroModelSelection,
): Promise<RecordedEngineResult<MonteCarloChunkResult>> {
  const flown = dispatchVehicle(baseInput.vehicle, baseInput.options);
  assertCommittedAdmission(flown, aeroModel);
  return engineInvokeRecorded<MonteCarloChunkResult>('run_ensemble_chunk', {
    req: {
      vehicle: vehicleDto(flown),
      motor: motorDto(baseInput.motor),
      options: deriveRunOptions('runEnsembleChunk', flown, baseInput.options),
      sigmas: perturbations,
      nRuns,
      seed,
      version,
      runStart,
      runEnd,
    },
  }, { lane: 'batch', signal });
}

/** APCP chamber equilibrium via the Rust core (only path). */
export async function solveChamber(chamberPressure?: number): Promise<ApcpEquilibrium> {
  return getInvoke()<ApcpEquilibrium>('solve_chamber', {
    pressure: chamberPressure ?? 10_000_000,
  });
}

/** Frozen-flow nozzle isentropics via the Rust core (only path). */
export interface NozzlePerformance {
  ispVac: number;
  ispSea: number;
  cstar: number;
  cfVac: number;
  cfSea: number;
  exitMach: number;
}

export async function nozzlePerformance(
  tc: number,
  gamma: number,
  molWeight: number,
  pc: number,
  pe: number,
  pa: number,
): Promise<NozzlePerformance> {
  return getInvoke()<NozzlePerformance>('nozzle_performance', {
    tc, gamma, molWeight, pc, pe, pa,
  });
}

/** Propellant ingredient (SI: J/mol, kg/m³). Formula maps element → atoms. */
export interface PropellantIngredient {
  id: string;
  name: string;
  formula: Record<string, number>;
  hfJPerMol: number;
  density: number;
  source: string;
}

/** One recipe line: a built-in ingredient id or a custom ingredient; mass or %. */
export type RecipeLine =
  | { ingredientId: string; mass: number }
  | { ingredient: PropellantIngredient; mass: number };

export interface PropellantRequest {
  recipe: RecipeLine[];
  /** Pa. */
  chamberPressure: number;
  /** Pa — give this or `areaRatio`. */
  exitPressure?: number;
  areaRatio?: number;
  /** Pa, default 101 325. */
  ambientPressure?: number;
}

export interface NozzleStation {
  pressure: number;
  temperature: number;
  /** CEA "M" (1/n), kg/kmol. */
  molWeight: number;
  gamma: number;
  cp: number;
  soundSpeed: number;
  velocity: number;
  mach: number;
  density: number;
  /** Ae/At; null in the chamber. */
  areaRatio: number | null;
}

export interface RocketPerformance {
  chamber: NozzleStation;
  throat: NozzleStation;
  exit: NozzleStation;
  cstar: number;
  cf: number;
  cfVac: number;
  cfAmbient: number;
  /** Seconds. */
  isp: number;
  ispVac: number;
  ispAmbient: number;
}

export interface PropellantResult {
  density: number;
  enthalpy: number;
  /** Shifting-equilibrium expansion. */
  equilibrium: RocketPerformance;
  /** Composition frozen at the chamber. */
  frozen: RocketPerformance;
  chamberSpecies: { name: string; moleFraction: number }[];
  exitSpecies: { name: string; moleFraction: number }[];
}

/** Built-in propellant ingredient table via the Rust core (only path). */
export async function ingredientLibrary(): Promise<PropellantIngredient[]> {
  return getInvoke()<PropellantIngredient[]>('ingredient_library');
}

/** Theoretical rocket performance of any recipe via the Rust core (only path). */
export async function propellantPerformance(request: PropellantRequest): Promise<PropellantResult> {
  return getInvoke()<PropellantResult>('propellant_performance', { request });
}

/** Barrowman stability assembly via the Rust core (only path). */
export async function stabilityOf(
  vehicle: RocketVehicle,
  aeroModel?: AeroModelSelection,
  lane: Lane = 'interactive',
): Promise<StabilityAnalysis> {
  return (await stabilityOfRecorded(vehicle, aeroModel, lane)).value;
}

export async function stabilityOfRecorded(
  vehicle: RocketVehicle,
  aeroModel?: AeroModelSelection,
  lane: Lane = 'interactive',
): Promise<RecordedEngineResult<StabilityAnalysis>> {
  const recorded = await engineInvokeRecorded<StabilityAnalysis>(
    'stability',
    aeroModel === undefined
      ? { vehicle: vehicleDto(vehicle) }
      : { vehicle: vehicleDto(vehicle), aeroModel },
    { lane },
  );
  return { ...recorded, value: qualifyGeometryStability(recorded.value) };
}

/** Mach 0–4 drag/CP curves via the Rust core (only path). */
export async function aeroCurvesOf(
  vehicle: RocketVehicle,
  motorBurning = false,
  aeroModel?: AeroModelSelection,
): Promise<AeroCurveResult> {
  return getInvoke()<AeroCurveResult>('aero_curves', {
    vehicle: vehicleDto(vehicle),
    motorBurning,
    ...(aeroModel === undefined ? {} : { aeroModel }),
  });
}

export function aeroCurvePairOf(vehicle: RocketVehicle, aeroModel: AeroModelSelection): Promise<[AeroCurveResult, AeroCurveResult]> {
  return engineInvoke('aero_curves_pair', { vehicle: vehicleDto(vehicle), aeroModel });
}

/** Scoped pre-run status for a selected aero model (panels vs flight). */
export interface AeroModelStatus {
  panels: 'supported' | 'fallback' | 'refused';
  flight: 'supported' | 'fallback' | 'refused';
  reasons: string[];
  assumptions: string[];
}

export async function aeroModelStatusOf(
  vehicle: RocketVehicle,
  aeroModel: AeroModelSelection,
): Promise<AeroModelStatus> {
  return getInvoke()<AeroModelStatus>('aero_model_status', {
    vehicle: vehicleDto(vehicle),
    aeroModel,
  });
}

/** Whole-vehicle mass rollup via the Rust core (only path). */
export async function aggregateMassOf(vehicle: RocketVehicle): Promise<VehicleMassRollup> {
  return getInvoke()<VehicleMassRollup>('aggregate_mass', { vehicle: vehicleDto(vehicle) });
}
