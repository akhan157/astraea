/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Tooltip } from 'radix-ui';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useProjectStore } from '../../state/project';
import { useSessionStore } from '../../state/session';
import { PartsTree } from '../shell/PartsTree';
import { PartInspector } from '../shell/Inspector';
import { FlightStage, ResultsTable } from './Flight';
import { FlightTimeline } from './FlightTimeline';
import { toFlightRun } from '../data/adapter';
import { flightResult, resetConsoleState } from '../testFixtures';
import type { FlightRun } from '../data/contract';
import { createProjectEnvelope, readProject, writeProject } from '../../formats/projectJson';

beforeEach(() => {
  resetConsoleState();
  useSessionStore.getState().setConsole({
    stage: 'airframe',
    selectedId: useProjectStore.getState().project.vehicle.components[0]?.id ?? null,
    hoverId: null,
    scrubT: 0,
  });
});

afterEach(() => {
  cleanup();
});

function sampleFlightRun(): FlightRun {
  const vehicle = useProjectStore.getState().project.vehicle;
  return toFlightRun(flightResult(), vehicle, 'certified', 'test-key', 1, 10);
}

describe('Native 2-stage authoring, canards, and multi-stage Flight UI', () => {
  it('keeps single-stage Inspector clean and exposes 2-stage staging controls once a booster is added', async () => {
    const { rerender } = render(<PartInspector />);
    expect(screen.queryByText('Two-stage staging')).toBeNull();

    // Add booster stage via PartsTree "Add part" menu
    const tree = render(<PartsTree />);
    fireEvent.click(screen.getByRole('button', { name: /Add part/ }));
    fireEvent.click(screen.getByRole('button', { name: /Add booster stage/ }));
    expect(useProjectStore.getState().project.vehicle.staging?.stages).toHaveLength(2);
    expect(tree.container.querySelectorAll('[data-stage-badge="S1"]').length).toBeGreaterThanOrEqual(2);
    expect(tree.container.querySelectorAll('[data-stage-badge="S2"]').length).toBeGreaterThanOrEqual(1);

    rerender(<PartInspector />);
    expect(screen.getByText('Two-stage staging')).toBeTruthy();

    // Enable max ignition tilt lockout
    fireEvent.click(screen.getByRole('button', { name: /Enable max ignition tilt lockout/i }));
    expect(useProjectStore.getState().project.vehicle.staging?.stages[0].maxIgnitionTiltDeg).toBe(20);

    // Disable max ignition tilt lockout
    fireEvent.click(screen.getByRole('button', { name: /Clear max ignition tilt lockout/i }));
    expect(useProjectStore.getState().project.vehicle.staging?.stages[0].maxIgnitionTiltDeg).toBeUndefined();

    // Booster recovery control: defaults to Ballistic, 1-click Add booster parachute & Switch to ballistic
    expect(screen.getByText(/Ballistic \(no S1 parachute\)/i)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Add booster parachute/i }));
    const afterAddChute = useProjectStore.getState().project.vehicle;
    const s1Ids = new Set(afterAddChute.staging!.stages[1].componentIds);
    const s1Chutes = afterAddChute.components.filter((c) => c.type === 'parachute' && s1Ids.has(c.id));
    expect(s1Chutes).toHaveLength(1);
    rerender(<PartInspector />);
    // Booster parachute resolves cleanly in S1 scope without false "Not opened in flights" warning.
    expect(screen.getByText('Booster (S1)')).toBeTruthy();
    expect(screen.getByText('Opens at booster apogee.')).toBeTruthy();

    // Preflight accepts a Main role on both S2 and S1 without false clash.
    const { preflight } = await import('../../application/caseResolver');
    const storeState = useProjectStore.getState();
    const withBothMain = structuredClone(storeState.project);
    for (const comp of withBothMain.vehicle.components) {
      if (comp.type === 'parachute' && (comp.id === s1Chutes[0]!.id || comp.name.toLowerCase().includes('main'))) {
        comp.deployRole = 'main';
      }
    }
    const pf = preflight({ vehicle: withBothMain.vehicle, motorId: withBothMain.workspace.motorId, options: withBothMain.workspace.launch }, {});
    expect(pf.issues.filter((i) => i.code === 'parachute-roles')).toHaveLength(0);

    fireEvent.click(screen.getByRole('button', { name: /Switch to ballistic/i }));
    const afterBallistic = useProjectStore.getState().project.vehicle;
    expect(afterBallistic.components.filter((c) => c.id === s1Chutes[0]!.id)).toHaveLength(0);

    // Remove booster stage restores clean single-stage state
    fireEvent.click(screen.getByRole('button', { name: /Remove booster stage/i }));
    expect(useProjectStore.getState().project.vehicle.staging).toBeUndefined();
    rerender(<PartInspector />);
    expect(screen.queryByText('Two-stage staging')).toBeNull();
  });

  it('adds forward canards cleanly via PartsTree', () => {
    const beforeFins = useProjectStore.getState().project.vehicle.components.filter((c) => c.type === 'trapezoidfinset').length;
    render(<PartsTree />);
    fireEvent.click(screen.getByRole('button', { name: /Add part/ }));
    fireEvent.click(screen.getByRole('button', { name: /Forward canards/i }));
    const afterFins = useProjectStore.getState().project.vehicle.components.filter((c) => c.type === 'trapezoidfinset').length;
    expect(afterFins).toBe(beforeFins + 1);
  });

  it('renders booster landing summary, lockout notice, stage events, and optional booster altitude curve in Flight', () => {
    const singleRun = sampleFlightRun();
    const single = render(<Tooltip.Provider><ResultsTable run={singleRun} /></Tooltip.Provider>);
    expect(single.container.querySelector('[data-booster-summary]')).toBeNull();
    expect(single.container.querySelector('[data-ignition-lockout]')).toBeNull();
    single.unmount();

    const stagedRun: FlightRun = {
      ...singleRun,
      ignitionLockedOut: true,
      ignitionTiltDeg: 24.5,
      lockoutReason: 'Stage 2 ignition locked out: zenith tilt 24.5° exceeds 15.0° limit',
      events: [
        ...singleRun.events,
        { t: 1.9, kind: 'stage_separation', label: 'Stage separation', altitude: 140, velocity: 95 },
        { t: 2.4, kind: 'stage_lockout', label: 'Ignition lockout', altitude: 180, velocity: 82 },
      ],
      boosterTrajectory: {
        separationTime: 1.9,
        separationAltitude: 140,
        apogeeAltitude: 210,
        apogeeTime: 4.5,
        landingPosition: { x: 42, y: 18, z: 0 },
        landingDistance: 45.7,
        landingVelocity: 14.2,
        impactTime: 18.4,
        descentTime: 16.5,
        boosterMass: 0.25,
        hasRecovery: false,
        terminated: true,
        points: [
          { time: 1.9, x: 5, y: 2, altitude: 140, speed: 95 },
          { time: 4.5, x: 18, y: 7, altitude: 210, speed: 12 },
          { time: 18.4, x: 42, y: 18, altitude: 0, speed: 14.2 },
        ],
      },
    };

    const resView = render(<Tooltip.Provider><ResultsTable run={stagedRun} /></Tooltip.Provider>);
    expect(resView.container.querySelector('[data-ignition-lockout="true"]')).toBeTruthy();
    expect(resView.container.querySelector('[data-booster-summary="true"]')).toBeTruthy();
    expect(resView.getByText(/Jettisoned booster landing/i)).toBeTruthy();
    expect(resView.getByText(/Impact time \(T\+\)/i)).toBeTruthy();
    expect(resView.getByText(/Upper-stage ignition locked out/i)).toBeTruthy();
    resView.unmount();

    const tlView = render(<Tooltip.Provider><FlightTimeline run={stagedRun} /></Tooltip.Provider>);
    const boosterToggle = tlView.container.querySelector('[data-channel-toggle="booster"]') as HTMLButtonElement;
    expect(boosterToggle).toBeTruthy();
    expect(tlView.container.querySelector('[data-pane-overlay="altitude"]')).toBeTruthy();
    fireEvent.click(boosterToggle);
    expect(tlView.container.querySelector('[data-pane-overlay="altitude"]')).toBeNull();
    tlView.unmount();

    // Ensure FlightStage doesn't throw when rendering with empty state
    useSessionStore.getState().setConsole({ stage: 'flight' });
    const stageView = render(<Tooltip.Provider><FlightStage /></Tooltip.Provider>);
    expect(stageView.container).toBeTruthy();
  });

  it('round-trips maxIgnitionTiltDeg in project JSON and rejects out-of-range tilt limits', () => {
    render(<PartsTree />);
    fireEvent.click(screen.getByRole('button', { name: /Add part/ }));
    fireEvent.click(screen.getByRole('button', { name: /Add booster stage/ }));
    const staged = structuredClone(useProjectStore.getState().project.vehicle);
    staged.staging!.stages[0].maxIgnitionTiltDeg = 18.5;

    const env = createProjectEnvelope({ vehicle: staged });
    const parsed = readProject(writeProject(env));
    expect(parsed.vehicle.staging?.stages[0].maxIgnitionTiltDeg).toBe(18.5);

    const badRaw = writeProject(env).replace('"maxIgnitionTiltDeg": 18.5', '"maxIgnitionTiltDeg": 120');
    expect(() => readProject(badRaw)).toThrow(/maxIgnitionTiltDeg/);

    // Non-contiguous staging JSON is rejected fail-closed by readProject.
    const nonContig = structuredClone(staged);
    nonContig.staging!.stages[0].componentIds = [nonContig.components[0].id, nonContig.components.at(-1)!.id];
    nonContig.staging!.stages[1].componentIds = nonContig.components.slice(1, -1).map((c) => c.id);
    expect(() => readProject(writeProject(createProjectEnvelope({ vehicle: nonContig })))).toThrow(/contiguous/i);
  });

  it('refuses moveComponent across a stage boundary and labels 3-stage rockets accurately in Inspector', async () => {
    const { consoleActions } = await import('../store');
    consoleActions.addBoosterStage();
    const staged = useProjectStore.getState().project.vehicle;
    const boosterFirstId = staged.staging!.stages[1].componentIds[0];
    const moveRes = consoleActions.moveComponent(boosterFirstId, -1);
    expect(moveRes.ok).toBe(false);

    // 3-stage Inspector labeling & single lowest-stage removal with motor promotion.
    const { CERTIFIED_MOTORS } = await import('../../propulsion/motorDatabase');
    const motorIds = Object.keys(CERTIFIED_MOTORS);
    const boosterMotorId = motorIds[0]!;
    const midMotorId = motorIds[1] ?? motorIds[0]!;
    const midMotor = CERTIFIED_MOTORS[midMotorId]!;
    const sustainerMotor = CERTIFIED_MOTORS[motorIds[2] ?? midMotorId]!;
    consoleActions.setMotor(boosterMotorId);

    const threeStage = structuredClone(staged);
    const stage1Tube = {
      id: 's1-extra-tube',
      name: 'Stage 1 Tube',
      type: 'bodytube' as const,
      length: 0.2,
      outerDiameter: 0.05,
      innerDiameter: 0.046,
      isMotorMount: true,
      materialId: 'cardboard',
    };
    threeStage.components = [...threeStage.components, stage1Tube];
    threeStage.staging = {
      stages: [
        { ...threeStage.staging!.stages[0], motor: sustainerMotor },
        { ...threeStage.staging!.stages[1], name: 'Mid', motor: midMotor, ignitionDelayS: 0.3 },
        { name: 'Booster', componentIds: [stage1Tube.id], ignitionDelayS: 0, separationDelayS: 0.2 },
      ],
    };
    consoleActions.setVehicle({ components: threeStage.components, staging: threeStage.staging }, 'Seed 3-stage');
    const view = render(<PartInspector />);
    expect(screen.getByText('3-stage staging')).toBeTruthy();
    expect(screen.getByText(/Stage 3 · Sustainer/)).toBeTruthy();
    expect(screen.getByText(/Stage 2 · Mid/)).toBeTruthy();
    expect(screen.getByText(/Stage 1 · Booster/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Remove Stage 1 \(booster\)/i }));
    const afterRemove = useProjectStore.getState().project;
    expect(afterRemove.vehicle.staging?.stages).toHaveLength(2);
    expect(afterRemove.workspace.motorId).toBe(midMotorId);
    // Atomic undo restores both the 3 stages and the original Stage 1 motor.
    useProjectStore.getState().undo();
    const afterUndo = useProjectStore.getState().project;
    expect(afterUndo.vehicle.staging?.stages).toHaveLength(3);
    expect(afterUndo.workspace.motorId).toBe(boosterMotorId);

    // Stage 2 motor sharing a certified id/designation with a modified thrust curve
    // must register under a non-colliding record instead of substituting the catalog curve.
    const { motorOfId } = await import('../store');
    const customCurveMotor = {
      ...midMotor,
      thrustCurve: midMotor.thrustCurve.map((pt) => ({ time: pt.time, thrust: pt.thrust * 1.15 })),
    };
    const customThreeStage = structuredClone(threeStage);
    customThreeStage.staging!.stages[1] = {
      ...customThreeStage.staging!.stages[1],
      motor: customCurveMotor,
    };
    consoleActions.setVehicle(
      { components: customThreeStage.components, staging: customThreeStage.staging },
      'Seed 3-stage custom curve',
    );
    consoleActions.removeBoosterStage();
    const afterCustomRemove = useProjectStore.getState().project;
    expect(afterCustomRemove.workspace.motorId).not.toBe(midMotorId);
    const promoted = motorOfId(afterCustomRemove.workspace.motorId);
    expect(promoted?.thrustCurve[1]?.thrust).toBeCloseTo(customCurveMotor.thrustCurve[1]!.thrust, 6);
    view.unmount();
  });
});
