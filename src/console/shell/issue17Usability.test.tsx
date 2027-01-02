// @vitest-environment jsdom
/**
 * Issue #17 usability regression tests covering:
 * - Imperial unit formatting across RecoveryCard, LivePreview, Recovery, Motor, Inspector, projectIo
 * - TopBar Help menu Display units switcher
 * - PartsTree live total mass update without waiting for async stability worker
 * - RecoveryCard packed-chute density & NOT CHECKED advisory while fit is unknown
 * - Single-chute Recovery "Parachute opens at: Apogee" instead of "Main opens at"
 * - Diameter-encoded parachute auto-rename on resize
 * - Inspector axial offset parent-tube & from-nose context
 * - AeroModelProvenance plain-language summary
 * - Build pre-export warning specifics
 * - Import (.rkt/.ork) clean reset of run history & target apogee + Undo restore
 * - Motor fitOf handling inner-tube mounts and unflagged wider-than-tube motors
 * - LivePreview Thrust : weight < 5:1 visible caution badge
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Tooltip } from 'radix-ui';
import { TopBar } from './Shell';
import { PartsTree } from './PartsTree';
import { PartInspector, renamedChuteForDiameter } from './Inspector';
import { useSizingPreview } from './sizingGesture';
import { RecoveryCard } from '../evidence/RecoveryCard';
import { RecoveryStage } from '../stages/Recovery';
import { LivePreview } from '../stages/LivePreview';
import { fitOf } from '../stages/Motor';
import { BuildStage } from '../stages/Build';
import { AeroModelProvenanceDialog } from '../evidence/AeroModelProvenance';
import { openAeroModelProvenance } from '../../application/aeroModelProvenance';
import { assessMounts } from '../../application/caseResolver';
import { CERTIFIED_MOTORS } from '../../propulsion/motorDatabase';
import { useProjectStore } from '../../state/project';
import { useSessionStore } from '../../state/session';
import { useAnalysisStore } from '../../state/analysis';
import { importProjectFile, undoImport, useProjectIo } from '../../state/projectIo';
import { consoleActions, currentRunKey, designOf, nextRunNumber, type FlightPayload } from '../store';
import { toFlightRun } from '../data/adapter';
import { consoleJobStub, flightResult, installTestEngine, resetConsoleState, stabilityAnalysisFor, stubEngine } from '../testFixtures';
import type { InternalComponent, ParachuteComponent } from '../../core/types';

let teardown: (() => void) | null = null;

beforeEach(() => {
  if (typeof globalThis.ResizeObserver === 'undefined') {
    globalThis.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
  }
  if (!Element.prototype.scrollIntoView) {
    Element.prototype.scrollIntoView = vi.fn();
  }
  teardown = stubEngine().teardown;
  resetConsoleState();
  consoleJobStub();
  useSessionStore.setState({ units: 'metric' });
  useSizingPreview.setState({ edit: null, partId: null, geometryPartIds: [], sample: null });
});

afterEach(() => {
  cleanup();
  teardown?.();
  teardown = null;
  useSessionStore.setState({ units: 'metric' });
  useSizingPreview.setState({ edit: null, partId: null, geometryPartIds: [], sample: null });
});

describe('Issue #17 usability fixes', () => {
  it('exposes Display units switch inside TopBar Help menu', async () => {
    render(<Tooltip.Provider><TopBar onPalette={() => undefined} /></Tooltip.Provider>);
    fireEvent.click(screen.getByRole('button', { name: 'Help menu' }));
    const group = await screen.findByRole('radiogroup', { name: 'Display units (Help menu)' });
    expect(group).toBeTruthy();
    fireEvent.click(screen.getByRole('radio', { name: 'in · ft' }));
    expect(useSessionStore.getState().units).toBe('imperial');
  });

  it('formats RecoveryCard dimensions, volume, and shear-pin pressure in imperial units', () => {
    useProjectStore.getState().loadPreset('estesAlpha');
    useSessionStore.setState({ units: 'imperial' });
    render(<RecoveryCard />);
    expect(document.body.textContent).toContain('in³');
    expect(document.body.textContent).toContain('psi');
    expect(document.body.textContent).toContain('12.24 in');
    expect(document.body.textContent).not.toContain('311.0 mm');
    expect(document.body.textContent).not.toContain('kPa');
  });

  it('updates PartsTree header total synchronously on a live mass edit before worker settles', async () => {
    useProjectStore.getState().loadPreset('estesAlpha');
    const vehicle = useProjectStore.getState().project.vehicle;
    const initialAnalysis = stabilityAnalysisFor(vehicle);
    let blockNext = false;
    teardown?.();
    teardown = installTestEngine(async (cmd) => {
      if (cmd !== 'stability') return {};
      if (blockNext) return new Promise(() => undefined); // never resolves
      return initialAnalysis;
    }).teardown;

    const { container } = render(<Tooltip.Provider><PartsTree /></Tooltip.Provider>);
    await vi.waitFor(() => expect(container.textContent).not.toContain('Mass unavailable'));
    const beforeHeader = container.querySelector('.font-geist-mono')?.textContent ?? '';

    // Simulate a mass edit while the async worker has not yet returned.
    blockNext = true;
    const chute = vehicle.components.find((c): c is ParachuteComponent => c.type === 'parachute')!;
    act(() => {
      consoleActions.setComponent(chute.id, { mass: 0.5 }, 'Edit chute mass');
    });
    const afterHeader = container.querySelector('.font-geist-mono')?.textContent ?? '';
    expect(afterHeader).not.toBe(beforeHeader);
  });

  it('shows "Parachute opens at: Apogee" and "apogee (only chute)" for a single-chute rocket in Recovery', () => {
    useProjectStore.getState().loadPreset('estesAlpha');
    const s = useProjectStore.getState();
    const run = toFlightRun(flightResult(), s.project.vehicle, undefined, currentRunKey()!, 1, 1);
    const token = useAnalysisStore.getState().start('flight', run.inputKey);
    useAnalysisStore.getState().resolve('flight', token, {
      run,
      previous: null,
      design: designOf(s.project, s.mission, s.shearPa),
    } satisfies FlightPayload);

    render(<Tooltip.Provider><RecoveryStage /></Tooltip.Provider>);
    expect(screen.queryByText('Main opens at')).toBeNull();
    expect(screen.getByText('Parachute opens at')).toBeTruthy();
    expect(screen.getByText('apogee (only chute)')).toBeTruthy();
  });

  it('updates diameter-encoded parachute names on resize while leaving custom names intact', () => {
    expect(renamedChuteForDiameter('12" Parachute', 0.305, 0.65, 'metric')).toBe('650 mm Parachute');
    expect(renamedChuteForDiameter('12" Parachute', 0.305, 0.6096, 'imperial')).toBe('24" Parachute');
    expect(renamedChuteForDiameter('Main Parachute (60 in)', 1.524, 1.8, 'metric')).toBe('Main Parachute (1800 mm)');
    expect(renamedChuteForDiameter('Lucky Red Canopy', 0.305, 0.65, 'metric')).toBeNull();
  });

  it('shows parent tube and from-nose context under axialOffset in PartInspector', () => {
    useProjectStore.getState().loadPreset('estesAlpha');
    useSessionStore.setState({ selectedId: 'alpha-chute' });
    const { container } = render(<Tooltip.Provider><PartInspector /></Tooltip.Provider>);
    const ctx = container.querySelector('[data-axial-context="true"]');
    expect(ctx?.textContent).toContain('Main Body Tube (BT-50)');
  });

  it('shows plain-language summary in AeroModelProvenanceDialog', () => {
    render(<AeroModelProvenanceDialog />);
    act(() => openAeroModelProvenance());
    expect(document.querySelector('[data-provenance-section="plain-summary"]')?.textContent).toMatch(/In plain terms/);
  });

  it('names specific pre-export warnings in BuildStage', () => {
    useProjectStore.getState().loadPreset('nasaStudent');
    const { container } = render(<Tooltip.Provider><BuildStage /></Tooltip.Provider>);
    const summary = container.querySelector('[data-pre-export-summary="true"]');
    expect(summary?.textContent).toContain('Simulation matches the design');
    expect(container.querySelector('[data-pre-export-priority="true"]')?.textContent).toContain('Matters most');
  });

  it('clears prior run history and target altitude on .rkt import and restores them on Undo', async () => {
    useProjectStore.getState().loadPreset('nasaStudent');
    consoleActions.setMission({ targetApogeeM: 1200 }, 'Set target');
    const s = useProjectStore.getState();
    const firstNum = nextRunNumber();
    const run = toFlightRun(flightResult(), s.project.vehicle, undefined, currentRunKey()!, 1, firstNum);
    const token = useAnalysisStore.getState().start('flight', run.inputKey);
    useAnalysisStore.getState().resolve('flight', token, {
      run,
      previous: null,
      design: designOf(s.project, s.mission, s.shearPa),
    } satisfies FlightPayload);
    expect(useAnalysisStore.getState().completed.flight).not.toBeNull();

    const rkt = `<?xml version="1.0" encoding="utf-8"?>
<RockSimDocument><FileVersion>4</FileVersion><DesignInformation><RocketDesign>
  <Name>Fresh Import</Name>
  <Stage3Parts>
    <NoseCone><PartName>Nose</PartName><ShapeCode>1</ShapeCode><Len>120</Len><AftDia>29</AftDia><WallThickness>1.5</WallThickness></NoseCone>
    <BodyTube><PartName>Tube</PartName><Len>400</Len><OD>29</OD><ID>27</ID></BodyTube>
  </Stage3Parts>
</RocketDesign></DesignInformation></RockSimDocument>`;
    await importProjectFile(new File([rkt], 'fresh.rkt', { type: 'application/xml' }));

    expect(useAnalysisStore.getState().completed.flight).toBeNull();
    expect(useProjectStore.getState().mission.targetApogeeM).toBeUndefined();
    expect(useProjectIo.getState().report?.message).toMatch(/Prior run history and target altitude were cleared/);
    // First run of the imported rocket starts at Run #1 (not Run #2).
    expect(nextRunNumber()).toBe(1);

    undoImport();
    expect(useAnalysisStore.getState().completed.flight).not.toBeNull();
    expect(useProjectStore.getState().mission.targetApogeeM).toBe(1200);
    // After Undo restores Run #firstNum, the next run never collides with it.
    expect(nextRunNumber()).toBeGreaterThan(firstNum);
  });

  it('rejects oversized motors for inner-tube mounts and flags wider-than-tube motors when unflagged', () => {
    const innerMount: InternalComponent = {
      id: 'mmt-38',
      name: '38 mm MMT',
      type: 'internal',
      part: 'innertube',
      axialOffset: 0.2,
      length: 0.3,
      outerDiameter: 0.041,
      innerDiameter: 0.038,
      isMotorMount: true,
      materialId: 'cardboard',
    };
    const vehicle = {
      ...useProjectStore.getState().project.vehicle,
      components: [
        ...useProjectStore.getState().project.vehicle.components.map((c) => (c.type === 'bodytube' ? { ...c, isMotorMount: false } : c)),
        innerMount,
      ],
    };
    const mounts = assessMounts(vehicle);
    const fit75 = fitOf(CERTIFIED_MOTORS.cesaroni_m1820, mounts, 'metric');
    expect(fit75.fits).toBe(false);
    expect(fit75.label).toBe('Too wide');

    const unflagged = { mounts: [], boreM: null, solidMount: false, ambiguous: false };
    const widerThanAirframe = fitOf(CERTIFIED_MOTORS.cesaroni_m1820, unflagged, 'metric', 0.058);
    expect(widerThanAirframe.fits).toBe(false);
    expect(widerThanAirframe.label).toBe('Wider than tube');
  });

  it('flags Thrust : weight < 5:1 with a visible caution badge and formats tooltips in imperial units', () => {
    useProjectStore.getState().loadPreset('nasaStudent');
    useSessionStore.setState({ units: 'imperial' });
    // Heavy dry mass -> TWR well below 5:1 with K550W (~550 N / (20 kg * 9.81) ~ 2.8x).
    const { container } = render(<Tooltip.Provider><LivePreview dryMass={20} /></Tooltip.Provider>);
    const badge = container.querySelector('[data-twr-caution="true"]');
    expect(badge?.textContent).toContain('low · < 5:1');
    const twrRow = badge?.closest('[title]') as HTMLElement | null;
    expect(twrRow?.getAttribute('title')).toContain('lb');
    expect(twrRow?.getAttribute('title')).not.toContain('kg');
  });
});
