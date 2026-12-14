// @vitest-environment jsdom
/**
 * Small and short windows (0.12 audit): the stage rail scrolls instead of
 * hiding Recovery/Verify/Build behind the status bar (issue #23), and the top
 * bar and status bar keep every control reachable at phone width (issue #24).
 * jsdom has no layout, so these pin the overflow contract; the browser suite
 * measures the real geometry at 390×844 and 844×390.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Tooltip } from 'radix-ui';
import { StageRail, StatusBar, TopBar } from './Shell';
import { useOnboardingStore } from './onboardingState';
import { useProjectStore } from '../../state/project';
import { useAnalysisStore } from '../../state/analysis';
import { consoleJobStub, stubEngine } from '../testFixtures';

class ResizeObserverStub { observe(): void {} unobserve(): void {} disconnect(): void {} }

let teardown: () => void;
const initialMode = useOnboardingStore.getState().interfaceMode;
beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal('ResizeObserver', ResizeObserverStub);
  teardown = stubEngine().teardown;
  useProjectStore.getState().loadPreset('nasaStudent');
  useAnalysisStore.getState().reset();
  useOnboardingStore.setState({ interfaceMode: 'essentials' });
  consoleJobStub();
});
afterEach(() => {
  cleanup();
  teardown();
  vi.unstubAllGlobals();
  useOnboardingStore.setState({ interfaceMode: initialMode });
});

const classes = (el: Element | null) => (el?.getAttribute('class') ?? '').split(/\s+/);

describe('responsive shell', () => {
  it('the stage rail scrolls vertically and its items never squash', () => {
    render(<Tooltip.Provider><StageRail /></Tooltip.Provider>);
    const rail = screen.getByRole('navigation', { name: 'Workspaces' });
    expect(classes(rail)).toEqual(expect.arrayContaining(['overflow-y-auto', 'min-h-0']));
    // Essentials shows Design, Results, Checks, and More (containing Aero & Build).
    const essentialsItems = rail.querySelectorAll('button');
    expect(essentialsItems.length).toBe(4);
    for (const item of essentialsItems) expect(classes(item)).toContain('shrink-0');
    fireEvent.click(screen.getByRole('button', { name: 'More workspaces' }));
    expect(screen.getByRole('button', { name: /^Aero/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /^Build/ })).toBeTruthy();

    // Engineering/Research keeps all five workspaces directly on the rail.
    act(() => useOnboardingStore.setState({ interfaceMode: 'advanced' }));
    const items = rail.querySelectorAll('button');
    expect(items.length).toBe(5);
    for (const item of items) expect(classes(item)).toContain('shrink-0');
  });

  it('the top bar scrolls rather than clipping, and its controls keep their size', () => {
    render(<Tooltip.Provider><TopBar onPalette={() => undefined} /></Tooltip.Provider>);
    const header = document.querySelector('header');
    expect(classes(header)).toContain('overflow-x-auto');
    for (const name of ['Toggle parts panel', 'Project menu', 'Toggle inspector']) {
      expect(classes(screen.getByRole('button', { name }))).toContain('shrink-0');
    }
    // The Run button keeps its full accessible name at every width.
    expect(screen.getByRole('button', { name: /Run simulation/ })).toBeTruthy();
  });

  it('the status bar truncates its status text before the unit toggle', () => {
    render(<Tooltip.Provider><StatusBar /></Tooltip.Provider>);
    const footer = document.querySelector('footer');
    const toggle = screen.getByText('in · ft');
    let right: Element | null = toggle;
    while (right && right.parentElement !== footer) right = right.parentElement;
    expect(classes(right)).toEqual(expect.arrayContaining(['ml-auto', 'shrink-0']));
    expect(classes(footer?.firstElementChild ?? null)).toContain('min-w-0');
  });
});
