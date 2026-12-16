// @vitest-environment jsdom
/**
 * Usability roadmap tests:
 * - Polished welcome with recommended guided example & work preservation
 * - Resumable progress separate from welcome dismissal & unavailable storage
 * - Interactive task-based coaching (edit/undo, freshness, verify, save/reopen)
 * - Visible Help menu & searchable Learning Center / glossary
 * - Optional Essentials / Engineering disclosure
 * - Narrow-screen compact read-only summary & keyboard accessibility
 */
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

import Workstation from '../Workstation';
import { StartChooser, openStartChooser, useStartChooser } from './StartChooser';
import { Onboarding } from './Onboarding';
import { HelpCenter } from './HelpCenter';
import { TopBar, StatusBar, Palette } from './Shell';
import {
  closeHelpCenter,
  GUIDED_FLIGHT_TASKS,
  openHelpCenter,
  resetOnboardingState,
  shouldShowWelcomeOnStart,
  TOURED_KEY,
  ONBOARDING_STATE_KEY,
  useOnboardingStore,
} from './onboardingState';
import { searchHelpItems } from './helpGlossary';
import { consoleActions, useConsoleJobs } from '../store';
import { useProjectStore } from '../../state/project';
import { useSessionStore } from '../../state/session';
import { resetProjectLibrary } from '../../state/projectLibrary';
import { consoleJobStub, resetConsoleState, stubEngine } from '../testFixtures';

class ResizeObserverStub { observe(): void {} unobserve(): void {} disconnect(): void {} }

let teardown: (() => void) | null = null;
let restoreMatchMedia: (() => void) | null = null;

function stubPhoneMedia(isPhone: boolean): void {
  const existing = window.matchMedia;
  window.matchMedia = ((query: string) => ({
    matches: isPhone && (/max-width: 719px/.test(query) || /max-width: 1023px/.test(query) || /max-width: 1279px/.test(query)),
    media: query,
    onchange: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
  restoreMatchMedia = () => { window.matchMedia = existing; };
}

beforeEach(() => {
  localStorage.clear();
  resetOnboardingState(true);
  resetProjectLibrary();
  useStartChooser.setState({ open: false, pending: null });
  closeHelpCenter();
  resetConsoleState();
  consoleJobStub();
  vi.stubGlobal('ResizeObserver', ResizeObserverStub);
  if (typeof Element.prototype.scrollIntoView !== 'function') Element.prototype.scrollIntoView = () => undefined;
  teardown = stubEngine().teardown;
  useSessionStore.setState({ stage: 'design', selectedId: null, rightOpen: false, leftOpen: true, onboarding: null });
});

afterEach(() => {
  cleanup();
  teardown?.();
  teardown = null;
  restoreMatchMedia?.();
  restoreMatchMedia = null;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('welcome screen and separate dismissal/progress tracking', () => {
  it('leads with Recommended Try a guided example and tracks welcome dismissal separately from tour completion', () => {
    render(<StartChooser canResume={false} />);
    act(() => openStartChooser());

    expect(screen.getByText('Recommended')).toBeTruthy();
    expect(screen.getByText(/Explore a practice project, make one change, and save a copy/)).toBeTruthy();

    // Closing welcome marks welcomeDismissed without marking the tour completed or dismissed.
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    const st = useOnboardingStore.getState();
    expect(st.welcomeDismissed).toBe(true);
    expect(st.tourStatus).toBe('not_started');
  });

  it('asks before replacing unsaved edits when launching the guided example', () => {
    act(() => { consoleActions.setOptions({ windSpeedSurface: 7 }, 'Surface wind'); });
    render(<StartChooser canResume={false} />);
    act(() => openStartChooser());

    fireEvent.click(screen.getByRole('button', { name: /Try a guided example/ }));
    expect(screen.getByRole('alertdialog', { name: 'Replace the current design?' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Keep my design' }));
    expect(useSessionStore.getState().onboarding).toBeNull();
  });

  it('defaults to Essentials, preserves legacy Engineering and restores a Research preference', () => {
    resetOnboardingState(true);
    expect(useOnboardingStore.getState().interfaceMode).toBe('essentials');
    localStorage.setItem(ONBOARDING_STATE_KEY, '{');
    resetOnboardingState();
    expect(useOnboardingStore.getState().interfaceMode).toBe('essentials');
    localStorage.setItem(TOURED_KEY, '1');
    resetOnboardingState();
    expect(useOnboardingStore.getState()).toMatchObject({ interfaceMode: 'advanced', welcomeDismissed: true });
    localStorage.removeItem(ONBOARDING_STATE_KEY);
    resetOnboardingState();
    expect(useOnboardingStore.getState().interfaceMode).toBe('advanced');
    useOnboardingStore.getState().setInterfaceMode('research');
    resetOnboardingState();
    expect(useOnboardingStore.getState().interfaceMode).toBe('research');
  });

  it('still shows welcome on first visit when localStorage is unavailable and warns that storage is temporary', () => {
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Blocked', 'SecurityError');
    });
    resetOnboardingState();
    expect(useOnboardingStore.getState().interfaceMode).toBe('essentials');
    expect(shouldShowWelcomeOnStart()).toBe(true);
    expect(useOnboardingStore.getState().storagePersistent).toBe(false);

    render(<StartChooser canResume={false} />);
    act(() => openStartChooser());
    expect(screen.getByRole('status').textContent).toMatch(/Browser storage is temporary/i);

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    // Dismissed in memory for this session even without persistent storage.
    expect(shouldShowWelcomeOnStart()).toBe(false);
    spy.mockRestore();
  });
});

describe('interactive task-based coaching and resumable progress', () => {
  it('tracks part selection, live edit, and Undo on Step 2, and pauses/resumes progress without losing step', async () => {
    useOnboardingStore.getState().dismissWelcome();
    consoleActions.setVehicle({ name: 'Earlier work' }, 'Rename');
    expect(useProjectStore.getState().past.length).toBeGreaterThan(0);
    useSessionStore.setState({ onboarding: 1, stage: 'design', selectedId: 'nsl-fin' });
    render(<Onboarding />);

    expect(screen.getByRole('dialog', { name: 'Guided tour' })).toBeTruthy();
    expect(useOnboardingStore.getState().completedTasks['select-part']).toBe(true);

    expect((screen.getByRole('button', { name: 'Try Undo' }) as HTMLButtonElement).disabled).toBe(true);
    // Make a live edit and confirm task completion.
    act(() => { consoleActions.setOptions({ windSpeedSurface: 8 }, 'Surface wind'); });
    await waitFor(() => expect(useOnboardingStore.getState().completedTasks['make-edit']).toBe(true));

    // Trigger Undo via the coach card's Try Undo button.
    fireEvent.click(screen.getByRole('button', { name: /Try Undo/ }));
    await waitFor(() => expect(useOnboardingStore.getState().completedTasks['try-undo']).toBe(true));

    // Advance to Step 3 and then Pause.
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(useSessionStore.getState().onboarding).toBe(2);
    expect(useOnboardingStore.getState().tourStep).toBe(2);

    fireEvent.click(screen.getByRole('button', { name: /Pause$/ }));
    expect(useSessionStore.getState().onboarding).toBeNull();
    expect(useOnboardingStore.getState().tourStatus).toBe('in_progress');
    expect(useOnboardingStore.getState().tourStep).toBe(2);

    // StartChooser now offers to resume at Step 3 of 6.
    render(<StartChooser canResume={false} />);
    act(() => openStartChooser());
    const resumeBtn = screen.getByRole('button', { name: /Resume guided example \(Step 3 of 6\)/ });
    fireEvent.click(resumeBtn);
    expect(useSessionStore.getState().onboarding).toBe(2);
  });

  it('requires a newly completed flight even when existing results are current', async () => {
    await act(async () => { await useConsoleJobs.getState().run(); });
    useOnboardingStore.getState().markTaskDone('run-flight');
    useOnboardingStore.getState().markTaskDone('check-freshness');
    useSessionStore.setState({ onboarding: 3, stage: 'flight' });
    render(<Onboarding />);

    expect(screen.getByText('Run #1 · current — results match your design')).toBeTruthy();
    expect(useOnboardingStore.getState().completedTasks[GUIDED_FLIGHT_TASKS.run]).toBeUndefined();
    expect(useOnboardingStore.getState().completedTasks[GUIDED_FLIGHT_TASKS.freshness]).toBeUndefined();

    await act(async () => {
      const jobs = useConsoleJobs.getState();
      const interrupted = jobs.run();
      jobs.cancelRun();
      await interrupted;
    });
    expect(useOnboardingStore.getState().completedTasks[GUIDED_FLIGHT_TASKS.run]).toBeUndefined();

    await act(async () => { await useConsoleJobs.getState().run(); });
    expect(useOnboardingStore.getState().completedTasks[GUIDED_FLIGHT_TASKS.run]).toBe(true);
    expect(useOnboardingStore.getState().completedTasks[GUIDED_FLIGHT_TASKS.freshness]).toBe(true);
  });

  it('shows result freshness states and inline glossary terms on Step 4 (Flight)', async () => {
    await act(async () => { await useConsoleJobs.getState().run(); });
    act(() => { consoleActions.setOptions({ windSpeedSurface: 9 }, 'Surface wind'); });
    useSessionStore.setState({ onboarding: 3, stage: 'flight' });
    render(<Onboarding />);

    expect(screen.getByText(/Outdated — 1 change since Run #1/)).toBeTruthy();

    fireEvent.click(screen.getByText('Explain terms'));
    fireEvent.click(screen.getByRole('button', { name: '6-DOF simulation' }));
    expect(screen.getByText(/six degrees of freedom/i)).toBeTruthy();

    // Clicking "Read full guide in Help" opens the Help Center to that topic.
    fireEvent.click(screen.getByRole('button', { name: /Read full guide in Help/ }));
    expect(useOnboardingStore.getState().tourStatus).toBe('in_progress');
  });

  it('lets the user name, save, and reopen a copy on Step 6, and handles temporary storage gracefully', async () => {
    useSessionStore.setState({ onboarding: 5, stage: 'design' });
    render(<Onboarding />);

    const input = screen.getByLabelText('Copy name');
    fireEvent.change(input, { target: { value: '   ' } });
    fireEvent.click(screen.getByRole('button', { name: /Save to library/ }));
    expect(screen.getByRole('status').textContent).toMatch(/Enter a name for your copy/);
    expect(useOnboardingStore.getState().completedTasks['save-copy']).toBeUndefined();
    fireEvent.change(input, { target: { value: 'My Practice Rocket' } });
    fireEvent.click(screen.getByRole('button', { name: /Save to library/ }));

    await waitFor(() => expect(screen.getByRole('status').textContent).toMatch(/Saved “My Practice Rocket” to browser library.*Automatic recovery was not confirmed/));
    expect(useOnboardingStore.getState().completedTasks['save-copy']).toBe(true);

    const reopenBtn = screen.getByRole('button', { name: /Reopen saved copy/ });
    fireEvent.click(reopenBtn);
    await waitFor(() => expect(screen.getByRole('status').textContent).toMatch(/Reopened “My Practice Rocket”/));
    expect(useOnboardingStore.getState().completedTasks['reopen-copy']).toBe(true);

    // Completing the final step marks the tour completed.
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(useOnboardingStore.getState().tourStatus).toBe('completed');
    expect(useSessionStore.getState().onboarding).toBeNull();
  });

  it('warns and offers file download when storage is temporary on Step 6', () => {
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Blocked', 'SecurityError');
    });
    useOnboardingStore.setState({ storagePersistent: false });
    useSessionStore.setState({ onboarding: 5, stage: 'design' });
    render(<Onboarding />);

    expect(screen.getByText(/Browser storage is temporary in this session/i)).toBeTruthy();
    expect(screen.queryByLabelText('Copy name')).toBeNull();
    expect(screen.queryByRole('button', { name: /Save to library/ })).toBeNull();
    expect(screen.getByRole('button', { name: /Download file copy/ })).toBeTruthy();
    spy.mockRestore();
  });
});

describe('visible Help menu, searchable Learning Center, and Essentials/Engineering disclosure', () => {
  it('searches across plain-language glossary terms and reference-frame explainers', () => {
    expect(searchHelpItems('6-dof').some((e) => e.id === 'six-dof')).toBe(true);
    expect(searchHelpItems('nose tip').some((e) => e.id === 'cg-datum-convention')).toBe(true);
    expect(searchHelpItems('calibers').some((e) => e.id === 'stability-margin-units')).toBe(true);
    expect(searchHelpItems('stale').some((e) => e.id === 'result-freshness')).toBe(true);
    expect(searchHelpItems('unknown', 'workflow').some((e) => e.id === 'check-statuses')).toBe(true);
  });

  it('renders a visible Help menu in TopBar and opens the searchable Help Center', async () => {
    render(
      <Tooltip.Provider>
        <TopBar onPalette={() => undefined} />
        <HelpCenter onOpenShortcuts={() => undefined} />
      </Tooltip.Provider>,
    );

    const helpBtn = screen.getByRole('button', { name: 'Help menu' });
    expect(helpBtn.className).toContain('shrink-0');
    fireEvent.click(helpBtn);

    fireEvent.click(await screen.findByRole('button', { name: /Learning center & glossary/i }));
    const dialog = await screen.findByRole('dialog', { name: 'Help & Learning Center' });
    expect(dialog).toBeTruthy();

    const search = within(dialog).getByRole('searchbox', { name: 'Search help and glossary' });
    fireEvent.change(search, { target: { value: '6-DOF' } });
    expect(within(dialog).getByRole('option', { name: /6-DOF simulation/ })).toBeTruthy();
  });

  it('supports switching between Essentials and Engineering disclosure without removing expert paths', async () => {
    await act(async () => { await useConsoleJobs.getState().run(); });
    useOnboardingStore.getState().setInterfaceMode('essentials');

    const { unmount } = render(
      <Tooltip.Provider>
        <StatusBar />
      </Tooltip.Provider>,
    );

    // Essentials indicator appears in StatusBar and hides secondary Max/Rail exit metrics.
    expect(screen.getByRole('button', { name: 'Workspace detail · Essentials' })).toBeTruthy();
    expect(screen.queryByText(/Rail exit/)).toBeNull();

    // Switching back to Engineering restores full telemetry.
    fireEvent.click(screen.getByRole('button', { name: 'Workspace detail · Essentials' }));
    expect(useOnboardingStore.getState().interfaceMode).toBe('essentials');
    fireEvent.click(screen.getByRole('button', { name: 'Engineering' }));
    expect(useOnboardingStore.getState().interfaceMode).toBe('advanced');
    expect(screen.getByText(/Rail exit/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Essentials' }));
    expect(screen.queryByText(/Rail exit/)).toBeNull();
    unmount();

    // Expert commands remain available in Palette even while Essentials mode is active.
    useOnboardingStore.getState().setInterfaceMode('essentials');
    render(
      <Tooltip.Provider>
        <Palette open={true} setOpen={() => undefined} openShortcuts={() => undefined} />
      </Tooltip.Provider>,
    );
    expect(screen.getByText(/Turn on Labs/)).toBeTruthy();
    expect(screen.getByText(/Switch workspace detail \(Essentials → Engineering\)/)).toBeTruthy();
  });
});

describe('narrow screen summary and keyboard Escape preservation', () => {
  it('shows a compact read-only summary with verdict and vehicle info on narrow screens', async () => {
    localStorage.setItem(TOURED_KEY, '1');
    stubPhoneMedia(true);
    await act(async () => { await useConsoleJobs.getState().run(); });
    render(<Workstation />);

    const dialog = screen.getByRole('dialog', { name: 'Astraea is designed for a desktop-size window' });
    expect(within(dialog).getByText(useProjectStore.getState().project.vehicle.name)).toBeTruthy();
    expect(within(dialog).getByText(/Verify verdict:/)).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: 'Continue anyway' })).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: /Save file/ })).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: /Help/ })).toBeTruthy();
  });

  it('does not clear part selection when Escape closes Help Center', async () => {
    localStorage.setItem(TOURED_KEY, '1');
    useSessionStore.setState({ selectedId: 'nsl-bt1', rightOpen: true });
    render(<Workstation />);

    act(() => openHelpCenter());
    await waitFor(() => expect(screen.getByRole('dialog', { name: 'Help & Learning Center' })).toBeTruthy());
    fireEvent.keyDown(document.body, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Help & Learning Center' })).toBeNull());
    expect(useSessionStore.getState().selectedId).toBe('nsl-bt1');
  });
});

describe('workspace detail and first visit', () => {
  it('focuses the recommended action and remembers Research without changing the project', async () => {
    const project = useProjectStore.getState().project;
    render(<StartChooser canResume={false} />);
    act(() => openStartChooser());
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Try a guided example' })));
    expect(screen.queryByRole('button', { name: 'Research' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Workspace · Essentials' }));
    expect(screen.getByRole('button', { name: 'Essentials' }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Research' }));
    act(() => resetOnboardingState());
    expect(useOnboardingStore.getState().interfaceMode).toBe('research');
    expect(useProjectStore.getState().project).toBe(project);
    expect(searchHelpItems('provenance').some(item => item.id === 'run-provenance')).toBe(true);
  });

  it('shows provenance for the prior result and flags edits without enabling experimental models', async () => {
    useOnboardingStore.getState().setInterfaceMode('research');
    await useConsoleJobs.getState().run();
    const { WorkspaceContext } = await import('./WorkspaceContext');
    render(<WorkspaceContext />);
    expect(screen.getByText(/Run provenance · Current/)).toBeTruthy();
    expect(screen.getByText(/test engine/)).toBeTruthy();
    act(() => consoleActions.setOptions({ windSpeedSurface: 7 }, 'Surface wind'));
    expect(screen.getByText(/Run provenance · Outdated/)).toBeTruthy();
    expect(useSessionStore.getState().researchMode).toBe(false);
    act(() => useOnboardingStore.getState().setInterfaceMode('advanced'));
    expect(screen.queryByText(/Run provenance/)).toBeNull();
  });
});

describe('workstation dialog accessibility', () => {
  beforeEach(() => localStorage.setItem(TOURED_KEY, '1'));

  it('returns focus after dismissing the palette from its button and its keyboard toggle', async () => {
    render(<Workstation />);
    const launcher = screen.getByRole('button', { name: /Command palette/ });
    fireEvent.click(launcher);
    const dialog = screen.getByRole('dialog', { name: 'Command palette' });
    expect(document.activeElement).toBe(within(dialog).getByRole('combobox'));
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    await waitFor(() => expect(document.activeElement).toBe(launcher));

    const project = screen.getByRole('button', { name: 'Project menu' });
    act(() => project.focus());
    fireEvent.keyDown(project, { key: 'k', ctrlKey: true });
    expect(screen.getByRole('dialog', { name: 'Command palette' })).toBeTruthy();
    fireEvent.keyDown(document.activeElement!, { key: 'k', ctrlKey: true });
    await waitFor(() => expect(document.activeElement).toBe(project));
  });

  it('keeps focus in Keyboard shortcuts when opened from the palette and restores the launcher on close', async () => {
    render(<Workstation />);
    const launcher = screen.getByRole('button', { name: /Command palette/ });
    fireEvent.click(launcher);
    fireEvent.click(screen.getByRole('option', { name: /Keyboard shortcuts/ }));
    const close = within(screen.getByRole('dialog', { name: 'Keyboard' })).getByRole('button', { name: 'Close' });
    await waitFor(() => expect(document.activeElement).toBe(close));
    fireEvent.click(close);
    await waitFor(() => expect(document.activeElement).toBe(launcher));
  });

  it('returns focus to the active button after dismissing the keyboard shortcut list', async () => {
    render(<Workstation />);
    const launcher = screen.getByRole('button', { name: 'Project menu' });
    act(() => launcher.focus());
    fireEvent.keyDown(launcher, { key: '?' });
    const dialog = screen.getByRole('dialog', { name: 'Keyboard' });
    fireEvent.keyDown(within(dialog).getByRole('button', { name: 'Close' }), { key: 'Escape' });
    await waitFor(() => expect(document.activeElement).toBe(launcher));
  });

  it('restores the Help menu launcher after its shortcut list closes', async () => {
    render(<Workstation />);
    const launcher = screen.getByRole('button', { name: 'Help menu' });
    fireEvent.click(launcher);
    const menu = screen.getByRole('dialog', { name: 'Help menu' });
    fireEvent.click(within(menu).getByRole('button', { name: /Keyboard shortcuts/ }));
    const close = within(screen.getByRole('dialog', { name: 'Keyboard' })).getByRole('button', { name: 'Close' });
    await waitFor(() => expect(document.activeElement).toBe(close));
    fireEvent.keyDown(close, { key: 'Escape' });
    await waitFor(() => expect(document.activeElement).toBe(launcher));
  });

  it.each(['Project menu', 'Help menu', 'Start from a template'])('names the %s dialog', (name) => {
    render(<Workstation />);
    fireEvent.click(screen.getByRole('button', { name }));
    expect(screen.getByRole('dialog', { name })).toBeTruthy();
  });
});
