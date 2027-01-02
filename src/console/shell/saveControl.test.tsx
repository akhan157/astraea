// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Tooltip } from 'radix-ui';
import * as files from '../../io/files';
import { useProjectStore } from '../../state/project';
import { useProjectIo } from '../../state/projectIo';
import { listSavedProjects, resetProjectLibrary } from '../../state/projectLibrary';
import { useSessionStore } from '../../state/session';
import { consoleActions, useConsoleJobs } from '../store';
import { consoleJobStub, resetConsoleState, stubEngine } from '../testFixtures';
import { resetOnboardingState, useOnboardingStore } from './onboardingState';
import { SaveControl } from './ProjectChrome';
import { StatusBar, TopBar } from './Shell';
import { WorkspaceContext } from './WorkspaceContext';

class ResizeObserverStub { observe(): void {} unobserve(): void {} disconnect(): void {} }

let teardown: () => void;
const initialMode = useOnboardingStore.getState().interfaceMode;

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal('ResizeObserver', ResizeObserverStub);
  resetOnboardingState(true);
  resetProjectLibrary();
  resetConsoleState();
  consoleJobStub();
  teardown = stubEngine().teardown;
  useOnboardingStore.setState({ interfaceMode: 'essentials', storagePersistent: true });
  useProjectIo.setState({ report: null, status: null, activeLibrarySlot: null });
});

afterEach(() => {
  cleanup();
  teardown();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  useOnboardingStore.setState({ interfaceMode: initialMode });
});

describe('unified SaveControl and Essentials freshness clarity', () => {
  it('proposes a named library copy on first Save, updates it on ws:save (Ctrl+S), and detaches on project replacement', async () => {
    render(<Tooltip.Provider><SaveControl /></Tooltip.Provider>);
    const saveBtn = screen.getByRole('button', { name: 'Save project' });
    fireEvent.click(saveBtn);

    const nameInput = await screen.findByLabelText('Save project name') as HTMLInputElement;
    expect(nameInput.value).toContain('NASA Student Launch');
    fireEvent.change(nameInput, { target: { value: 'Student Copy A' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save to browser library' }));

    await waitFor(() => expect(useProjectIo.getState().activeLibrarySlot?.name).toBe('Student Copy A'));
    expect(useProjectStore.getState().file.kind).toBe('saved');

    // Subsequent edit marks unsaved; dispatching ws:save (Ctrl+S) updates the linked slot directly.
    act(() => consoleActions.setOptions({ windSpeedSurface: 9 }, 'Wind edit'));
    expect(useProjectStore.getState().file.kind).toBe('dirty-unsaved');
    act(() => { window.dispatchEvent(new CustomEvent('ws:save')); });

    await waitFor(() => expect(useProjectStore.getState().file.kind).toBe('saved'));
    const slots = await listSavedProjects();
    expect(slots).toHaveLength(1);
    expect(slots[0].name).toBe('Student Copy A');

    // Loading a different preset detaches the active slot so Save never overwrites an unrelated copy.
    act(() => consoleActions.loadPreset('estesAlpha'));
    expect(useProjectIo.getState().activeLibrarySlot).toBeNull();
  });

  it('leads with downloading an editable file when browser storage is blocked', async () => {
    useOnboardingStore.setState({ storagePersistent: false });
    const spy = vi.spyOn(files, 'saveProjectTo').mockResolvedValue({ via: 'browser', name: 'rocket.astraea.json' });
    render(<Tooltip.Provider><SaveControl /></Tooltip.Provider>);

    const btn = screen.getByRole('button', { name: 'Save project file' });
    expect(btn.textContent).toContain('Save file');
    fireEvent.click(btn);
    await waitFor(() => expect(spy).toHaveBeenCalledTimes(1));
  });

  it('shows clear outdated status beside Run simulation and hides green Valid run in StatusBar after an edit', async () => {
    await act(async () => { await useConsoleJobs.getState().run(); });
    render(<Tooltip.Provider><TopBar onPalette={() => undefined} /><StatusBar /></Tooltip.Provider>);

    expect(screen.getByText('Run #1 · current')).toBeTruthy();
    expect(screen.getByText('Run completed')).toBeTruthy();

    act(() => consoleActions.setOptions({ windSpeedSurface: 11 }, 'Wind edit'));
    expect(screen.getByText('Design changed · Run #1 out of date')).toBeTruthy();
    expect(screen.queryByText('Run completed')).toBeNull();
    expect(screen.getByText(/Run #1 apogee/)).toBeTruthy();
  });

  it('offers a direct selected-part link back to Design when PartsTree is collapsed on Results/Checks', () => {
    useSessionStore.setState({ stage: 'flight', leftOpen: false, selectedId: 'nsl-fins', onboarding: null, rightOpen: false });
    render(<WorkspaceContext />);
    const backBtn = screen.getByRole('button', { name: 'Edit High-Power Clipped Delta Fins' });
    fireEvent.click(backBtn);
    expect(useSessionStore.getState()).toMatchObject({ stage: 'design', selectedId: 'nsl-fins', rightOpen: true });
  });
});
