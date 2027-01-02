// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { Tooltip } from 'radix-ui';
import { useOnboardingStore } from '../shell/onboardingState';
import { consoleJobStub, resetConsoleState, stubEngine } from '../testFixtures';
import { useConsoleJobs } from '../store';
import { requestDockTab } from './common';
import { AeroStage } from './Aero';
import { FlightStage } from './Flight';
import { VerifyStage } from './Verify';
import { BuildStage } from './Build';

let teardown: () => void;
const initialMode = useOnboardingStore.getState().interfaceMode;

beforeEach(() => {
  teardown = stubEngine().teardown;
  resetConsoleState();
  consoleJobStub();
  useOnboardingStore.setState({ interfaceMode: 'essentials' });
});

afterEach(() => {
  cleanup();
  teardown();
  useOnboardingStore.setState({ interfaceMode: initialMode });
});

const button = (name: string | RegExp) => screen.getByRole('button', { name });
const tab = (name: string) => screen.queryByRole('tab', { name });

describe('Essentials stage controls', () => {
  it('keeps stability and flutter accessible and honors pending navigation to aero history', () => {
    requestDockTab('aero', 'history');
    render(<Tooltip.Provider><AeroStage /></Tooltip.Provider>);
    expect(tab('Flight model history')?.getAttribute('aria-selected')).toBe('true');
    fireEvent.click(button('Hide aero tools'));
    expect(tab('Flight model history')).toBeNull();
    expect(tab('Stability breakdown')?.getAttribute('aria-selected')).toBe('true');
    expect(tab('Fin flutter')).toBeTruthy();
    fireEvent.click(button('Show aero tools'));
    expect(tab('Air brakes')).toBeTruthy();
  });

  it('keeps run and mission available and opens a study requested from the command palette', () => {
    render(<Tooltip.Provider><FlightStage /></Tooltip.Provider>);
    expect(button('Run simulation')).toBeTruthy();
    expect(tab('Mission & Weather')).toBeTruthy();
    expect(tab('Trade study')).toBeNull();
    fireEvent.click(button('Show studies · Monte Carlo'));
    expect(tab('Monte Carlo')).toBeTruthy();
    fireEvent.click(button('Hide studies · Monte Carlo'));
    act(() => requestDockTab('flight', 'trade'));
    expect(tab('Trade study')?.getAttribute('aria-selected')).toBe('true');
    expect(button('Hide studies · Monte Carlo').getAttribute('aria-expanded')).toBe('true');
  });

  it('keeps studies open when the first flight completes', async () => {
    render(<Tooltip.Provider><FlightStage /></Tooltip.Provider>);
    fireEvent.click(button('Show studies · Monte Carlo'));
    expect(tab('Trade study')).toBeTruthy();
    await act(async () => { await useConsoleJobs.getState().run(); });
    expect(tab('Timeline')).toBeTruthy();
    expect(tab('Trade study')).toBeTruthy();
    expect(tab('Results')).toBeTruthy();
    // The button names Monte Carlo, so that is the tab it opens and keeps.
    expect(tab('Monte Carlo')?.getAttribute('aria-selected')).toBe('true');
  });

  it('keeps the selected study when the first flight completes', async () => {
    render(<Tooltip.Provider><FlightStage /></Tooltip.Provider>);
    act(() => requestDockTab('flight', 'trade'));
    expect(tab('Trade study')?.getAttribute('aria-selected')).toBe('true');
    await act(async () => { await useConsoleJobs.getState().run(); });
    expect(tab('Results')).toBeTruthy();
    expect(tab('Trade study')?.getAttribute('aria-selected')).toBe('true');
  });

  it('keeps the unified scorecard and validation available while report exports are folded', async () => {
    await act(async () => { await useConsoleJobs.getState().run(); });
    render(<Tooltip.Provider><VerifyStage /></Tooltip.Provider>);
    const table = screen.getByRole('table', { name: 'All checks' });
    expect(table).toBeTruthy();
    expect(document.querySelector('[data-ruleset-summary]')).toBeNull();
    // Every counted outcome in the verdict tiles corresponds 1-to-1 to a visible row.
    const countOf = (name: string) => Number(document.querySelector(`[data-verdict-count="${name}"]`)?.firstElementChild?.textContent ?? 0);
    const totalCounted = countOf('pass') + countOf('fail') + countOf('caution') + countOf('pending') + countOf('unknown') + countOf('unverified');
    expect(table.querySelectorAll('[data-score-row]').length).toBe(totalCounted);
    // Expanding a row reveals its contributing rules and sources inline.
    const firstRow = table.querySelector('[data-score-row]') as HTMLElement;
    fireEvent.click(firstRow);
    expect(table.querySelector('[data-score-details]')).not.toBeNull();
    expect(button(/Validation/)).toBeTruthy();
    expect(screen.queryByText('PDR/FRR report')).toBeNull();
    fireEvent.click(button('Show report exports'));
    expect(button('PDR/FRR report')).toBeTruthy();
    fireEvent.click(button('Hide report exports'));
    expect(screen.queryByText('.md')).toBeNull();
  });

  it('keeps the project, pre-export checks and an active simulator review reachable', () => {
    render(<Tooltip.Provider><BuildStage /></Tooltip.Provider>);
    expect(screen.getByText('Save project file')).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Pre-export check' })).toBeTruthy();
    expect(screen.queryByText('OpenRocket')).toBeNull();
    fireEvent.click(button(/^Show CAD/));
    const card = screen.getByText('OpenRocket').closest('article')!;
    fireEvent.click(within(card).getByRole('button', { name: 'Review export' }));
    fireEvent.click(button(/^Hide CAD/));
    expect(button('Confirm export')).toBeTruthy();
    fireEvent.click(button('Cancel export'));
    expect(screen.queryByText('OpenRocket')).toBeNull();
  });

  it.each(['advanced', 'research'] as const)('shows all study tabs immediately in %s', (interfaceMode) => {
    render(<Tooltip.Provider><FlightStage /></Tooltip.Provider>);
    act(() => useOnboardingStore.setState({ interfaceMode }));
    expect(tab('Trade study')).toBeTruthy();
    expect(tab('Monte Carlo')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Show studies/ })).toBeNull();
  });
});
