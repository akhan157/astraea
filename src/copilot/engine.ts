/**
 * Experimental copilot — engine access.
 *
 * The copilot reaches compute only through `CopilotEngine`, whose default
 * implementation forwards to the same native bridge the studios use
 * (`src/tauri/bridge.ts`). There is no TS fallback: outside the Tauri shell
 * every call rejects, and the copilot reports "not evaluated" (fail closed).
 * Tests inject their own engine.
 *
 * The confidence mapping below is PROVISIONAL until the engine branch's
 * `docs/ui-data-contract.md` lands; it is the only place that decides a
 * copilot confidence level.
 */
import type { RocketVehicle, StabilityAnalysis } from '../core/types';
import type { MotorSpec } from '../propulsion/motorDatabase';
import type { SixDofOptions, SixDofSimulationResult } from '../sim/sixDofSimulator';
import type { LaunchOptions } from '../application/caseResolver';
import { simulateFlight, stabilityOf } from '../tauri/bridge';
import type { Quantity } from './types';

export interface CopilotEngine {
  stability(vehicle: RocketVehicle): Promise<StabilityAnalysis>;
  simulate(vehicle: RocketVehicle, motor: MotorSpec, options: SixDofOptions): Promise<SixDofSimulationResult>;
}

export const nativeEngine: CopilotEngine = {
  stability: (vehicle) => stabilityOf(vehicle),
  simulate: (vehicle, motor, options) => simulateFlight(vehicle, motor, options),
};

/** A flight case the flight checks run against. */
export interface FlightCase {
  motor: MotorSpec;
  launch: LaunchOptions;
  /** Active drag calibration scale from the committed design; absent = model drag. */
  dragCdScale?: number;
  /** Active layered wind profile; absent = surface wind with power-law shear. */
  windTable?: Array<[number, number, number]>;
}

/** Same option mapping committed runs pass to `simulate_flight`, including active calibration and wind table. */
export function sixDofOptionsFor(
  launch: LaunchOptions,
  extras?: Pick<FlightCase, 'dragCdScale' | 'windTable'>,
): SixDofOptions {
  return {
    railLength: launch.railLengthM,
    railElevationDeg: launch.railElevationDeg,
    railAzimuthDeg: launch.railAzimuthDeg,
    windSpeedSurface: launch.windSpeedMps,
    windAzimuthDeg: launch.windAzimuthDeg,
    finCantAngleDeg: launch.finCantDeg,
    mainDeployAltitudeAGL: launch.mainDeployAltitudeM,
    ...(extras?.dragCdScale === undefined ? {} : { dragCdScale: extras.dragCdScale }),
    ...(extras?.windTable === undefined
      ? {}
      : { windTable: extras.windTable.map((row) => [...row] as [number, number, number]) }),
  };
}

/** Static-stability values: Barrowman model, never calibrated by flight data. */
export function stabilityQuantity(value: number, unit: string, unavailableReason?: string): Quantity {
  if (!Number.isFinite(value)) {
    return {
      value,
      unit,
      confidence: 'Unknown',
      source: 'stability',
      confidenceReason: unavailableReason ?? 'The engine did not produce a finite static-stability value.',
    };
  }
  return {
    value,
    unit,
    confidence: 'Modeled',
    source: 'stability',
    confidenceReason: 'Barrowman static model; not calibrated against flight data.',
  };
}

/**
 * Flight values: Unknown when the run's validity is UNKNOWN, Extrapolated
 * when it left the Mach/angle-of-attack envelope, otherwise Modeled. Nothing
 * from a simulation is Measured or Calibrated until the evidence loop exists.
 */
export function flightQuantity(result: SixDofSimulationResult, value: number, unit: string): Quantity {
  if (result.validity !== 'PASS') {
    return {
      value,
      unit,
      confidence: 'Unknown',
      source: 'simulate_flight',
      confidenceReason:
        result.validity === 'UNKNOWN'
          ? 'The run reported validity UNKNOWN (an unsupported flight segment).'
          : `The run reported validity ${result.validity}.`,
    };
  }
  if (!result.enveloped) {
    return {
      value,
      unit,
      confidence: 'Extrapolated',
      source: 'simulate_flight',
      confidenceReason: 'The run left the modeled envelope (Mach 0–4, angle of attack ≤ 30°).',
    };
  }
  return {
    value,
    unit,
    confidence: 'Modeled',
    source: 'simulate_flight',
    confidenceReason: '6-DOF simulation within its envelope; not calibrated against flight data.',
  };
}

export function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
