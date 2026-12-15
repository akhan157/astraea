// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, renderHook, waitFor } from '@testing-library/react';
import { PRESET_NASA_STUDENT_LAUNCH } from '../../state/presets';
import { installTestEngine, resetConsoleState } from '../testFixtures';
import { CALIBRATED_SWEEP_MODEL, fetchEffectiveAeroCurves, transonicPeakOf, useAeroSweep } from './useAeroSweep';
import { AERO_MODEL_VERSION_METHOD_ONLY, type AeroModelSelection } from '../../application/aeroModel';

const SAMPLE_CURVE = {
  dragCurves: [
    { mach: 0.3, totalCd: 0.41, cp: 2.2, staticMarginCalibers: 2.1 },
    { mach: 0.9, totalCd: 0.56, cp: 2.25, staticMarginCalibers: 2.2 },
    { mach: 1.05, totalCd: 0.65, cp: 2.3, staticMarginCalibers: 2.3 },
    { mach: 2.0, totalCd: 0.46, cp: 2.1, staticMarginCalibers: 1.9 },
  ],
  maxTransonicCd: 0.65,
  machAtMaxCd: 1.05,
  subsonicCd: 0.41,
  supersonicCdMach2: 0.46,
};

let teardown: (() => void) | null = null;

beforeEach(() => resetConsoleState());
afterEach(() => {
  cleanup();
  teardown?.();
  teardown = null;
});

describe('fetchEffectiveAeroCurves & useAeroSweep fallback flag', () => {
  it('returns fallbackToLegacy=false when calibrated built-up sweep succeeds, supporting both tuple and object access', async () => {
    teardown = installTestEngine(async (cmd) => {
      if (cmd === 'aero_curves_pair') return [SAMPLE_CURVE, SAMPLE_CURVE];
      throw new Error(`unexpected ${cmd}`);
    }).teardown;

    const res = await fetchEffectiveAeroCurves(PRESET_NASA_STUDENT_LAUNCH, undefined);
    expect(res.fallbackToLegacy).toBe(false);
    expect(res.off).toEqual(SAMPLE_CURVE);
    expect(res.on).toEqual(SAMPLE_CURVE);
    const [off, on] = res;
    expect(off).toBe(res.off);
    expect(on).toBe(res.on);
  });

  it('forwards the freeform polygon to the built-up pair without a legacy retry', async () => {
    const points = [
      { x: 0, y: 0 }, { x: 0.06, y: 0.12 }, { x: 0.18, y: 0.18 },
      { x: 0.30, y: 0.18 }, { x: 0.32, y: 0 },
    ];
    const vehicle = {
      ...PRESET_NASA_STUDENT_LAUNCH,
      components: PRESET_NASA_STUDENT_LAUNCH.components.map(c =>
        c.type === 'trapezoidfinset' ? {
          type: 'freeformfinset' as const, id: c.id, name: c.name, materialId: c.materialId,
          points, finCount: c.finCount, thickness: c.thickness,
          crossSection: c.crossSection, axialOffset: c.axialOffset,
        } : c),
    };
    const calls: string[] = [];
    teardown = installTestEngine(async (cmd, args) => {
      calls.push(cmd);
      expect(args?.aeroModel).toEqual(CALIBRATED_SWEEP_MODEL);
      expect(args?.vehicle).toMatchObject({
        components: expect.arrayContaining([expect.objectContaining({ type: 'freeformfinset', points })]),
      });
      return [SAMPLE_CURVE, SAMPLE_CURVE];
    }).teardown;
    const result = await fetchEffectiveAeroCurves(vehicle, undefined);
    expect(result.fallbackToLegacy).toBe(false);
    expect(calls).toEqual(['aero_curves_pair']);
  });

  it('returns fallbackToLegacy=true and exposes it on AeroSweep when built-up sweep refuses a shape', async () => {
    const seen: unknown[] = [];
    teardown = installTestEngine(async (cmd, args) => {
      if (cmd === 'aero_curves_pair') {
        seen.push(args?.aeroModel);
        throw new Error('calibrated unsupported feature: unsupported component');
      }
      if (cmd === 'aero_curves') {
        seen.push(args?.aeroModel);
        return SAMPLE_CURVE;
      }
      return {};
    }).teardown;

    const res = await fetchEffectiveAeroCurves(PRESET_NASA_STUDENT_LAUNCH, undefined);
    expect(res.fallbackToLegacy).toBe(true);
    expect(seen).toEqual([CALIBRATED_SWEEP_MODEL, undefined, undefined]);

    const { result } = renderHook(() => useAeroSweep(PRESET_NASA_STUDENT_LAUNCH, undefined, false));
    await waitFor(() => expect(result.current.sweep).not.toBeNull());
    expect(result.current.error).toBeNull();
    expect(result.current.sweep!.fallbackToLegacy).toBe(true);
    expect(result.current.sweep!.machAtMaxCd).toBe(1.05);
  });

  it('returns fallbackToLegacy=false when legacy drag is explicitly selected or an explicit aeroModel is provided', async () => {
    teardown = installTestEngine(async (cmd) => {
      if (cmd === 'aero_curves') return SAMPLE_CURVE;
      if (cmd === 'aero_curves_pair') return [SAMPLE_CURVE, SAMPLE_CURVE];
      return {};
    }).teardown;

    const legacyVehicle = { ...PRESET_NASA_STUDENT_LAUNCH, flightDragSource: 'legacy' as const };
    const legacyRes = await fetchEffectiveAeroCurves(legacyVehicle, undefined);
    expect(legacyRes.fallbackToLegacy).toBe(false);

    const explicitModel: AeroModelSelection = {
      modelId: 'aero-buildup',
      modelVersion: AERO_MODEL_VERSION_METHOD_ONLY,
      terms: { transonic: 'legacy' },
    };
    const explicitRes = await fetchEffectiveAeroCurves(PRESET_NASA_STUDENT_LAUNCH, explicitModel);
    expect(explicitRes.fallbackToLegacy).toBe(false);
  });

  it('transonicPeakOf selects the peak within the transonic band', () => {
    const peak = transonicPeakOf(
      [
        { mach: 0.0, off: 0.85, on: 0.8, cp: 2.0 },
        { mach: 0.85, off: 0.55, on: 0.5, cp: 2.1 },
        { mach: 1.1, off: 0.68, on: 0.62, cp: 2.2 },
        { mach: 2.0, off: 0.45, on: 0.4, cp: 2.0 },
      ],
      0.85,
      0.0,
    );
    expect(peak).toEqual({ cd: 0.68, mach: 1.1 });
  });
});
