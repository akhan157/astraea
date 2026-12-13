// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useProjectStore } from '../../state/project';
import { useSessionStore } from '../../state/session';
import * as workstation from '../store';
import { consoleActions, useConsoleJobs } from '../store';
import { consoleJobStub, resetConsoleState, stubEngine } from '../testFixtures';
import { useOnboardingStore } from './onboardingState';
import { RunReadiness } from './RunReadiness';
import { WorkspaceContext } from './WorkspaceContext';

let teardown: () => void;
beforeEach(() => {
  teardown = stubEngine().teardown;
  resetConsoleState();
  consoleJobStub();
  useOnboardingStore.setState({ interfaceMode: 'essentials' });
  useSessionStore.setState({ stage: 'verify', onboarding: null, rightOpen: false });
});
afterEach(() => {
  cleanup();
  teardown();
  vi.unstubAllGlobals();
});

describe('workspace run guidance', () => {
  it('routes a first visit to Flight without starting a run, then links current results to Verify', async () => {
    render(<WorkspaceContext />);
    expect(screen.getByRole('status').textContent).toBe('No saved result');
    fireEvent.click(screen.getByRole('button', { name: 'Open Flight' }));
    expect(useSessionStore.getState().stage).toBe('flight');
    expect(useConsoleJobs.getState().jobs.running).toBe(false);
    await act(async () => { await useConsoleJobs.getState().run(); });
    expect(screen.getByText('Current')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Open Verify' }));
    expect(useSessionStore.getState().stage).toBe('verify');
    expect(screen.queryByRole('button', { name: 'Open Flight' })).toBeNull();
    act(() => consoleActions.setOptions({ windSpeedSurface: 7 }, 'Surface wind'));
    expect(screen.getByText(/saved result uses earlier inputs/)).toBeTruthy();
  });

  it('distinguishes staged edits from a current result without applying them', async () => {
    await useConsoleJobs.getState().run();
    render(<><WorkspaceContext /><RunReadiness /></>);
    act(() => { useProjectStore.getState().stageComponents('airframe', 'nsl-bt1', { length: 0.5 }); });
    expect(screen.getByText('Edits pending')).toBeTruthy();
    expect(screen.getByLabelText('Run inputs').textContent).toContain('1 staged edit');
    fireEvent.click(screen.getByRole('button', { name: 'Review edits' }));
    expect(useSessionStore.getState()).toMatchObject({ stage: 'design', rightOpen: true });
    expect(screen.getByText('Edits pending')).toBeTruthy();
  });

  it('identifies previous results during a rerun and after failure', async () => {
    await useConsoleJobs.getState().run();
    render(<><WorkspaceContext /><RunReadiness /></>);
    act(() => { useConsoleJobs.setState({ jobs: { running: true, runError: null, mc: null } }); });
    expect(screen.getByText(/from the previous run/)).toBeTruthy();
    expect(screen.queryByText(/ready to simulate/)).toBeNull();
    act(() => { useConsoleJobs.setState({ jobs: { running: false, runError: 'Worker stopped', mc: null } }); });
    expect(screen.getByText(/previous result is unchanged/)).toBeTruthy();
    expect(screen.getByLabelText('Run inputs').textContent).toContain('Run simulation to retry');
    fireEvent.click(screen.getByRole('button', { name: 'Open Flight' }));
    expect(useConsoleJobs.getState().jobs.runError).toBe('Worker stopped');
  });

  it('keeps the technical diagnostic and repair action when inputs block a run', () => {
    consoleActions.setMotor('missing-catalog-entry');
    render(<><WorkspaceContext /><RunReadiness /></>);
    expect(screen.getByText(/Review the flagged inputs/)).toBeTruthy();
    expect(screen.getByLabelText('Run inputs').textContent).toContain('missing-catalog-entry');
    expect(screen.queryByText(/ready to simulate/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Repair motor assignment' }));
    expect(useSessionStore.getState()).toMatchObject({ stage: 'design', rightOpen: true });
  });

  it('separates complete inputs from browser support', () => {
    teardown();
    vi.stubGlobal('Worker', undefined);
    render(<><WorkspaceContext /><RunReadiness /></>);
    expect(screen.getByText('Engine unavailable')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Open Build' }));
    expect(useSessionStore.getState().stage).toBe('build');
    expect(screen.getByLabelText('Run inputs').textContent).toContain('WebAssembly and Web Workers');
    expect(screen.queryByText(/ready to simulate/)).toBeNull();
  });
});

it('reuses input checks across hover and timeline updates, but recomputes on drafts and edits', () => {
  const check = vi.spyOn(workstation, 'runPreflight');
  try {
    render(<RunReadiness />);
    const first = check.mock.calls.length;
    expect(first).toBeGreaterThan(0);
    act(() => useSessionStore.getState().setHoverId('nsl-bt1'));
    act(() => useSessionStore.getState().setScrubT(1));
    expect(check).toHaveBeenCalledTimes(first);
    act(() => useProjectStore.getState().stageComponents('airframe', 'nsl-bt1', { length: 0.5 }));
    const staged = check.mock.calls.length;
    expect(staged).toBeGreaterThan(first);
    act(() => consoleActions.setOptions({ windSpeedSurface: 7 }, 'Surface wind'));
    expect(check.mock.calls.length).toBeGreaterThan(staged);
  } finally {
    check.mockRestore();
  }
});
