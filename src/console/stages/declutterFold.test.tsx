// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { Tooltip } from 'radix-ui';

vi.mock('@react-three/fiber', () => ({
  Canvas: ({ children }: { children?: React.ReactNode }) => <div data-testid="canvas">{children}</div>,
  useThree: () => ({ camera: { position: { set: () => undefined } }, size: { width: 1, height: 1 }, controls: null }),
  useFrame: () => undefined,
}));

vi.mock('@react-three/drei', () => ({
  OrbitControls: () => null,
  Grid: () => null,
  GizmoHelper: () => null,
  GizmoViewcube: () => null,
}));

import { AirframeStage } from './Airframe';
import { AeroStage } from './Aero';
import { VerifyStage } from './Verify';
import { useProjectStore } from '../../state/project';
import { useSessionStore } from '../../state/session';
import { consoleJobStub, installTestEngine, resetConsoleState, stabilityAnalysis, stabilityAnalysisFor } from '../testFixtures';
import { CERTIFIED_MOTORS } from '../../propulsion/motorDatabase';

const INTRO = 'Subsonic component geometry and mass rollup; excludes the selected motor and depletion history. Pad all-up, burnout and powered-flight minimum margins are unavailable here.';

let teardown: (() => void) | null = null;

function stubStability(analysis = stabilityAnalysis()): void {
  teardown?.();
  teardown = installTestEngine(async (cmd: string) => (cmd === 'stability' ? analysis : {})).teardown;
}

beforeEach(() => {
  resetConsoleState();
  consoleJobStub();
  useSessionStore.setState({ validationOpen: false });
});

afterEach(() => {
  cleanup();
  teardown?.();
  teardown = null;
  resetConsoleState();
  useSessionStore.setState({ validationOpen: false });
});

function stabilityCard(): HTMLElement {
  return screen.getByRole('region', { name: 'Live stability and flight preview' });
}

/**
 * Liftoff margin for the current project under `analysis`, computed the way
 * the flight engine places the motor (aft end at the mount's aft end).
 */
function expectedLiftoff(analysis: ReturnType<typeof stabilityAnalysisFor>): number {
  const project = useProjectStore.getState().project;
  const motor = CERTIFIED_MOTORS[project.workspace.motorId]!;
  const mount = project.vehicle.components.find((c) => c.type === 'bodytube' && c.isMotorMount)!;
  const aft = analysis.contributions.find((c) => c.id === mount.id)!.axialEnd;
  const cg = (analysis.totalMass * analysis.cg + motor.totalMass * (aft - motor.length / 2)) / (analysis.totalMass + motor.totalMass);
  return (analysis.cp - cg) / analysis.referenceDiameter;
}

describe('Airframe stability card', () => {
  it('leads with stability at liftoff (motor loaded), says what it means and what to do, in Airframe and Aero', async () => {
    const vehicle = useProjectStore.getState().project.vehicle;
    const analysis = stabilityAnalysisFor(vehicle, { cp: 2.9, cg: 1.2, totalMass: 12, referenceDiameter: 0.152, staticMarginCalibers: (2.9 - 1.2) / 0.152 });
    const liftoff = expectedLiftoff(analysis);
    expect(liftoff).toBeGreaterThan(3);
    stubStability(analysis);
    render(<Tooltip.Provider><AirframeStage /></Tooltip.Provider>);
    await screen.findByText('More stability than needed');
    const strip = stabilityCard();
    expect(strip.textContent).toContain('Stability at liftoff');
    expect(strip.textContent).toMatch(/K550W.* loaded/);
    expect(strip.querySelector('[data-stability-advice]')!.textContent).toMatch(/smaller fins/);
    // The airframe-only margin stays visible, labelled as the secondary value.
    expect(strip.textContent).toContain('Airframe only, without the motor');
    expect(within(strip).getByLabelText(/Stability margin at liftoff/).textContent).toContain(liftoff.toFixed(2));

    cleanup();
    render(<Tooltip.Provider><AeroStage /></Tooltip.Provider>);
    // Aero is chart-first by default: its KPI strip leads with Stability at liftoff, and Show 3D view reveals the StabilityStrip.
    expect(screen.getByText('Stability at liftoff')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Show 3D view/i }));
    await screen.findByText('More stability than needed');
    expect(screen.getByText(INTRO)).toBeTruthy();
  });

  it('reads Stable with no advice when the liftoff margin is inside 1–3 cal', async () => {
    // A different preset: native stability is cached by vehicle content across tests.
    useProjectStore.getState().loadPreset('estesAlpha');
    const vehicle = useProjectStore.getState().project.vehicle;
    const base = stabilityAnalysisFor(vehicle, { cg: 0.25, totalMass: 0.03, referenceDiameter: 0.0248 });
    // Choose the CP so the loaded margin is 2 cal.
    const cgLoaded = base.cp - expectedLiftoff(base) * base.referenceDiameter;
    const analysis = { ...base, cp: cgLoaded + 2 * 0.0248 };
    stubStability(analysis);
    render(<Tooltip.Provider><AirframeStage /></Tooltip.Provider>);
    await screen.findByText('Stability at liftoff', { exact: false });
    const strip = stabilityCard();
    await vi.waitFor(() => expect(strip.querySelector('[data-stability-verdict]')!.textContent).toMatch(/^Stable/), { timeout: 3000 });
    expect(strip.querySelector('[data-stability-advice]')).toBeNull();
    expect(strip.querySelector('[data-margin-unavailable]')).toBeNull();
  });

  it('says Not checked, with the reason, when the CP is unavailable, and never folds it away', async () => {
    useProjectStore.getState().loadPreset('spaceport');
    const reason = 'The native engine published no CP for this vehicle.';
    stubStability(stabilityAnalysisFor(useProjectStore.getState().project.vehicle, { cpUnavailable: reason }));
    render(<Tooltip.Provider><AirframeStage /></Tooltip.Provider>);
    const warning = await screen.findByText(`Not checked: The centre of pressure is unknown: ${reason}`);
    const warningNode = warning.closest('[data-margin-unavailable]') as HTMLElement;
    expect(warningNode).not.toBeNull();
    expect(warningNode.closest('[data-fold]')).toBeNull();
    expect(stabilityCard().querySelector('[data-stability-verdict]')!.textContent).toBe('Not checked');
  });
});

describe('Verify stability check', () => {
  it('shows stability at liftoff before any run, with a run button for the flight checks', async () => {
    stubStability(stabilityAnalysisFor(useProjectStore.getState().project.vehicle, { cp: 2.9, cg: 1.2, totalMass: 12, referenceDiameter: 0.152 }));
    render(<Tooltip.Provider><VerifyStage /></Tooltip.Provider>);
    const row = await screen.findByText('Stability at liftoff');
    const scoreRow = row.closest('[data-score-row="static_margin"]') as HTMLElement;
    expect(scoreRow).not.toBeNull();
    expect(scoreRow.textContent).toContain('Caution');
    expect(scoreRow.textContent).toContain('≥ 1 cal (1–3 ideal)');
    expect(scoreRow.textContent).toMatch(/Trim fin area|smaller fins/i);
    expect(screen.getByRole('button', { name: /Run simulation/ })).toBeTruthy();
    expect(screen.getByText(/Stability is checked live; rail exit, recovery and flutter need a simulation/)).toBeTruthy();
  });
});

describe('Verify Validation card', () => {
  it('starts closed, opens on the heading, and stays open across a remount', () => {
    render(<Tooltip.Provider><VerifyStage /></Tooltip.Provider>);
    let toggle = document.querySelector('[data-validation-toggle]') as HTMLButtonElement;
    expect(toggle).not.toBeNull();
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    let panel = document.getElementById(toggle.getAttribute('aria-controls')!) as HTMLElement;
    expect(panel.hidden).toBe(true);
    expect(screen.getByText(/Verification checks the design against requirements using the model/)).toBeTruthy();
    expect(screen.getByLabelText('Flight log file')).toBeTruthy();
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(panel.hidden).toBe(false);

    cleanup();
    render(<Tooltip.Provider><VerifyStage /></Tooltip.Provider>);
    toggle = document.querySelector('[data-validation-toggle]') as HTMLButtonElement;
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    panel = document.getElementById(toggle.getAttribute('aria-controls')!) as HTMLElement;
    expect(panel.hidden).toBe(false);
  });
});

describe('sizing while the worker is busy', () => {
  it('retains both panels through a resize, then drops the old data on failure', async () => {
    const store = useProjectStore.getState();
    const resize = (length: number) => store.commitStructural('Resize', p => ({
      ...p, vehicle: { ...p.vehicle, components: p.vehicle.components.map(c =>
        c.type === 'nosecone' ? { ...c, length } : c) },
    }));
    resize(0.64123);
    const analysis = stabilityAnalysisFor(useProjectStore.getState().project.vehicle);
    let failing = false;
    teardown = installTestEngine(async cmd => {
      if (cmd !== 'stability') return {};
      if (failing) throw new Error('No result');
      return analysis;
    }).teardown;
    render(<Tooltip.Provider><AirframeStage /></Tooltip.Provider>);
    const strip = await screen.findByRole('region', { name: 'Live stability and flight preview' });
    const mass = document.querySelector('[data-mass-budget]')!;
    const total = mass.textContent;
    failing = true;
    act(() => resize(0.64124));
    expect(stabilityCard()).toBe(strip);
    expect(strip.querySelector('[data-stability-verdict]')?.textContent).toBe('Updating…');
    expect(document.querySelector('[data-mass-budget]')).toBe(mass);
    expect(mass.textContent).toBe(total);
    expect(mass.getAttribute('aria-busy')).toBe('true');
    await waitFor(() => expect(strip.isConnected).toBe(false));
    expect(mass.isConnected).toBe(false);
  });

  it('never carries results into a replacement project with the same part IDs', async () => {
    const store = useProjectStore.getState();
    store.commitStructural('Unique preview', p => ({ ...p, vehicle: { ...p.vehicle, name: 'First preview' } }));
    stubStability(stabilityAnalysisFor(useProjectStore.getState().project.vehicle));
    render(<Tooltip.Provider><AirframeStage /></Tooltip.Provider>);
    const strip = await screen.findByRole('region', { name: 'Live stability and flight preview' });
    const mass = document.querySelector('[data-mass-budget]')!;
    act(() => useProjectStore.setState(s => ({
      projectEpoch: s.projectEpoch + 1,
      project: { ...s.project, vehicle: { ...s.project.vehicle, name: 'Second preview' } },
    })));
    expect(strip.isConnected).toBe(false);
    expect(mass.isConnected).toBe(false);
  });
});
