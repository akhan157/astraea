// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Tooltip } from 'radix-ui';
import { resetConsoleState, stubEngine, consoleJobStub } from '../testFixtures';
import { useSessionStore } from '../../state/session';
import { consoleActions, useConsoleJobs } from '../store';
import { Onboarding } from './Onboarding';
import { SpotlightOverlay } from './SpotlightOverlay';
import { Palette } from './Shell';
import {
  closeFeatureExplorer,
  openFeatureExplorer,
  resetOnboardingState,
  useFeatureExplorer,
} from './onboardingState';

class ResizeObserverStub {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

let teardown: (() => void) | null = null;

function mockRect(el: HTMLElement, rect: Partial<DOMRect>) {
  const full: DOMRect = {
    x: rect.left ?? 100,
    y: rect.top ?? 100,
    left: rect.left ?? 100,
    top: rect.top ?? 100,
    width: rect.width ?? 160,
    height: rect.height ?? 36,
    right: (rect.left ?? 100) + (rect.width ?? 160),
    bottom: (rect.top ?? 100) + (rect.height ?? 36),
    toJSON: () => ({}),
  };
  el.getBoundingClientRect = () => full;
}

beforeEach(() => {
  localStorage.clear();
  resetOnboardingState(true);
  resetConsoleState();
  consoleJobStub();
  vi.stubGlobal('ResizeObserver', ResizeObserverStub);
  if (typeof Element.prototype.scrollIntoView !== 'function') Element.prototype.scrollIntoView = () => undefined;
  teardown = stubEngine().teardown;
  closeFeatureExplorer();
  Object.defineProperty(window, 'innerWidth', { value: 1280, configurable: true });
  Object.defineProperty(window, 'innerHeight', { value: 800, configurable: true });
});

afterEach(() => {
  teardown?.();
  teardown = null;
  cleanup();
  closeFeatureExplorer();
  resetConsoleState();
});

describe('SpotlightOverlay', () => {
  it('renders a dimmed cutout around the spotlight target, fades the helper cursor on pointermove, and handles Escape', async () => {
    const onEscape = vi.fn();
    const target = document.createElement('button');
    target.setAttribute('data-tour-target', 'run-sim');
    target.textContent = 'Run simulation';
    mockRect(target, { left: 960, top: 8, width: 140, height: 32 });
    document.body.appendChild(target);

    try {
      render(
        <SpotlightOverlay
          targetSelector='[data-tour-target="run-sim"]'
          tone="action"
          showGhostCursor={true}
          phaseKey="test-run-sim"
          onEscape={onEscape}
        >
          <div>Step coachmark content</div>
        </SpotlightOverlay>,
      );

      expect(screen.getByText('Step coachmark content')).toBeTruthy();
      expect(document.querySelector('[data-spotlight-scrim]')).not.toBeNull();
      expect(document.querySelector('[data-spotlight-ring="action"]')).not.toBeNull();
      expect(document.querySelector('[data-spotlight-cursor]')).not.toBeNull();

      // First pointer movement fades/dismisses the helper cursor so it never fights the user's real cursor.
      fireEvent.pointerMove(window, { clientX: 200, clientY: 200 });
      await waitFor(() => {
        expect(document.querySelector('[data-spotlight-cursor]')).toBeNull();
      });

      const dialog = screen.getByRole('dialog', { name: 'Guided tour' });
      fireEvent.keyDown(dialog, { key: 'Escape' });
      expect(onEscape).toHaveBeenCalledTimes(1);
    } finally {
      target.remove();
    }
  });

  it('switches focus ring tone when expanding from action trigger to live result', () => {
    const target = document.createElement('div');
    target.setAttribute('data-tour-target', 'flight-results');
    mockRect(target, { left: 100, top: 100, width: 700, height: 420 });
    document.body.appendChild(target);

    try {
      render(
        <SpotlightOverlay
          targetSelector='[data-tour-target="flight-results"]'
          tone="result"
          showGhostCursor={false}
          phaseKey="test-flight-results"
        >
          <div>Flight results expanded</div>
        </SpotlightOverlay>,
      );

      expect(document.querySelector('[data-spotlight-ring="result"]')).not.toBeNull();
      expect(document.querySelector('[data-spotlight-cursor]')).toBeNull();
    } finally {
      target.remove();
    }
  });
});

describe('6-step left-rail Spotlight Walkthrough', () => {
  it('progresses strictly in left-rail order Design → Design → Aero → Flight → Verify → Build', () => {
    useSessionStore.setState({ onboarding: 0, stage: 'design' });
    render(<Onboarding />);

    const expectedStages = ['design', 'design', 'aero', 'flight', 'verify', 'build'] as const;
    for (let i = 0; i < expectedStages.length; i++) {
      expect(useSessionStore.getState().onboarding).toBe(i);
      expect(useSessionStore.getState().stage).toBe(expectedStages[i]);
      if (i < expectedStages.length - 1) {
        fireEvent.click(screen.getByRole('button', { name: 'Next' }));
      }
    }
  });

  it('expands Flight spotlight from Run simulation trigger onto live results after a fresh run', async () => {
    const runBtn = document.createElement('button');
    runBtn.setAttribute('data-tour-target', 'run-sim');
    mockRect(runBtn, { left: 960, top: 8, width: 140, height: 32 });
    const results = document.createElement('div');
    results.setAttribute('data-tour-target', 'flight-results');
    mockRect(results, { left: 80, top: 90, width: 820, height: 480 });
    document.body.append(runBtn, results);

    try {
      useSessionStore.setState({ onboarding: 3, stage: 'flight' });
      render(<Onboarding />);

      // Before running: action ring targets Run simulation.
      expect(document.querySelector('[data-spotlight-ring="action"]')).not.toBeNull();
      expect(screen.queryByRole('button', { name: /Open 3D playback/ })).toBeNull();

      // Run simulation → spotlight expands onto results with green result ring + 3D playback button.
      await act(async () => {
        await useConsoleJobs.getState().run();
      });

      await waitFor(() => {
        expect(document.querySelector('[data-spotlight-ring="result"]')).not.toBeNull();
      });
      expect(screen.getByRole('button', { name: /Open 3D playback/ })).toBeTruthy();
    } finally {
      runBtn.remove();
      results.remove();
    }
  });

  it('expands Design Step 2 spotlight to the viewport after a live edit without requiring Undo', async () => {
    const inspector = document.createElement('aside');
    inspector.setAttribute('aria-label', 'Inspector');
    mockRect(inspector, { left: 960, top: 60, width: 300, height: 600 });
    const viewport = document.createElement('div');
    viewport.setAttribute('data-tour-target', 'design-viewport');
    mockRect(viewport, { left: 260, top: 60, width: 700, height: 500 });
    document.body.append(inspector, viewport);

    try {
      useSessionStore.setState({ onboarding: 1, stage: 'design', selectedId: 'nsl-fin' });
      render(<Onboarding />);

      expect(document.querySelector('[data-spotlight-ring="action"]')).not.toBeNull();

      act(() => {
        consoleActions.setOptions({ windSpeedSurface: 6 }, 'Surface wind');
      });

      await waitFor(() => {
        expect(document.querySelector('[data-spotlight-ring="result"]')).not.toBeNull();
      });
      // Spotlight switches to live result copy & marks Next ready immediately without requiring Undo.
      expect(screen.getByText(/Notice the updated 3D fin/)).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Next' })).toBeTruthy();
    } finally {
      inspector.remove();
      viewport.remove();
    }
  });
});

describe('5-chapter Feature Explorer & Command Palette customer aliases', () => {
  it('navigates across all 5 advanced chapters and switches stages cleanly', () => {
    useSessionStore.setState({ onboarding: null, stage: 'design' });
    act(() => openFeatureExplorer('modes'));
    render(<Onboarding />);

    expect(screen.getByRole('dialog', { name: 'Advanced feature explorer' })).toBeTruthy();

    fireEvent.click(screen.getByRole('tab', { name: 'Motors & Labs' }));
    expect(useFeatureExplorer.getState().chapter).toBe('motor');
    expect(useSessionStore.getState().stage).toBe('design');

    fireEvent.click(screen.getByRole('tab', { name: 'Revisions' }));
    expect(useFeatureExplorer.getState().chapter).toBe('revisions');
    expect(useSessionStore.getState().stage).toBe('design');

    fireEvent.click(screen.getByRole('tab', { name: 'Monte Carlo' }));
    expect(useFeatureExplorer.getState().chapter).toBe('studies');
    expect(useSessionStore.getState().stage).toBe('flight');

    fireEvent.click(screen.getByRole('tab', { name: 'Flight logs' }));
    expect(useFeatureExplorer.getState().chapter).toBe('evidence');
    expect(useSessionStore.getState().stage).toBe('verify');

    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(useFeatureExplorer.getState().chapter).toBeNull();
  });

  it('matches customer-vocabulary searches in Command Palette (flight log, drag calibration, monte carlo, bates, 3d playback)', () => {
    render(
      <Tooltip.Provider>
        <Palette open={true} setOpen={() => undefined} openShortcuts={() => undefined} />
      </Tooltip.Provider>,
    );

    const input = screen.getByRole('combobox');

    const queries = [
      { q: 'flight log', expected: /Flight log overlay & Validation/i },
      { q: 'calibration', expected: /Drag calibration/i },
      { q: 'monte carlo', expected: /Monte Carlo dispersion/i },
      { q: 'bates', expected: /Labs SRAD tools \(BATES & Propellant CEA\)/i },
      { q: '3d playback', expected: /Open 3D flight playback/i },
      { q: 'feature explorer', expected: /Explore advanced features/i },
    ];

    for (const { q, expected } of queries) {
      fireEvent.change(input, { target: { value: q } });
      expect(screen.getByRole('option', { name: expected })).toBeTruthy();
    }
  });
});
