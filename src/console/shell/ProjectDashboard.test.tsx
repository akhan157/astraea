// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PROJECT_LIBRARY_FALLBACK_KEY, resetProjectLibrary } from '../../state/projectLibrary';
import { saveProjectToLibrary } from '../../state/projectIo';
import { useProjectStore } from '../../state/project';
import { useRecoveryNote } from '../../state/workingSession';
import { consoleActions } from '../store';
import { resetConsoleState } from '../testFixtures';
import { ProjectList } from './ProjectList';
import { ProjectMenu } from './ProjectChrome';
import { openProjectDashboard, openStartChooser, StartChooser, useStartChooser } from './StartChooser';

beforeEach(() => {
  localStorage.clear();
  resetProjectLibrary({ indexedDB: null, storage: localStorage });
  resetConsoleState();
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
});

afterEach(() => {
  cleanup();
  useStartChooser.setState({ open: false, dashboard: false, pending: null });
  useRecoveryNote.setState({ message: null, tone: 'info', preserved: null });
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('opens from Project and keeps pins above recent saves across visits and searches', async () => {
  await saveProjectToLibrary('Alpha');
  await saveProjectToLibrary('Beta');
  render(<><ProjectMenu /><StartChooser canResume={false} /></>);
  fireEvent.click(screen.getByLabelText('Project menu'));
  fireEvent.click(await screen.findByText('Project dashboard'));
  fireEvent.click(await screen.findByLabelText('Pin Alpha'));
  fireEvent.click(screen.getByLabelText('Close'));
  act(openProjectDashboard);
  expect(await screen.findByLabelText('Unpin Alpha')).toBeTruthy();
  expect(screen.getAllByRole('heading').map(h => h.textContent)).toEqual(expect.arrayContaining(['Pinned', 'Recent projects']));
  expect(document.querySelector('[data-project="library-open"]')?.textContent).toContain('Alpha');
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'beta' } });
  expect(screen.queryByText('Alpha')).toBeNull();
  expect(screen.getByText('Beta')).toBeTruthy();
});

it('distinguishes an empty temporary library and a temporary recovery copy', async () => {
  resetProjectLibrary({ indexedDB: null, storage: null });
  useRecoveryNote.setState({
    message: 'Recovery storage failed', tone: 'error',
    preserved: { at: null, reason: 'late', restorable: true, durable: false, count: 1 },
  });
  render(<StartChooser canResume={false} />);
  act(openStartChooser);
  fireEvent.click(screen.getByText('Project dashboard'));
  expect(await screen.findByText(/Temporary library/)).toBeTruthy();
  expect(screen.getByText(/No saved projects/)).toBeTruthy();
  expect(screen.getByText('Recovery storage failed')).toBeTruthy();
  expect(screen.getByText(/Temporary recovery copy/)).toBeTruthy();
  expect(screen.getByText('Download kept copy')).toBeTruthy();
});

it('keeps edits on cancellation and replaces them only after confirmation', async () => {
  await saveProjectToLibrary('Earlier');
  const original = useProjectStore.getState().project.vehicle.name;
  consoleActions.setVehicle({ name: 'Working copy' }, 'Rename');
  render(<StartChooser canResume={false} />);
  act(openProjectDashboard);
  expect(screen.getByText('Unsaved edits')).toBeTruthy();
  fireEvent.click(await screen.findByText('Earlier'));
  expect(screen.getByRole('alertdialog').textContent).toContain('discards your unsaved edits');
  expect(screen.getByRole('alertdialog').textContent).toContain('can’t undo this replacement');
  fireEvent.click(screen.getByText('Keep my design'));
  expect(useProjectStore.getState().project.vehicle.name).toBe('Working copy');
  fireEvent.click(screen.getByText('Earlier'));
  fireEvent.click(screen.getByText('Replace'));
  await waitFor(() => expect(useProjectStore.getState().project.vehicle.name).toBe(original));
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('warns that opening a library project from the Project menu clears Undo', async () => {
  await saveProjectToLibrary('Menu copy');
  consoleActions.setVehicle({ name: 'Working copy' }, 'Rename');
  render(<ProjectMenu />);
  fireEvent.click(screen.getByLabelText('Project menu'));
  fireEvent.click(await screen.findByText('Menu copy'));
  expect(screen.getByRole('alertdialog').textContent).toContain('discards your unsaved edits and clears Undo history');
  fireEvent.click(screen.getByText('Keep my design'));
  expect(useProjectStore.getState().project.vehicle.name).toBe('Working copy');
});

it('explains the session limit before replacing edits with an example', async () => {
  consoleActions.setVehicle({ name: 'Working copy' }, 'Rename');
  render(<StartChooser canResume={false} />);
  act(openStartChooser);
  fireEvent.click(await screen.findByText('Try a guided example'));
  expect(screen.getByRole('alertdialog').textContent).toContain('Undo is available only in this session');
  fireEvent.click(screen.getByText('Replace'));
  act(() => useProjectStore.getState().undo());
  expect(useProjectStore.getState().project.vehicle.name).toBe('Working copy');
});

it('protects edits when choosing a file from the dashboard start action', async () => {
  consoleActions.setVehicle({ name: 'Working copy' }, 'Rename');
  render(<StartChooser canResume={false} />);
  act(openProjectDashboard);
  fireEvent.click(await screen.findByText(/New project or import/));
  fireEvent.change(screen.getByLabelText('Import a rocket file'), { target: { files: [new File([], 'copy.json')] } });
  expect(screen.getByRole('alertdialog').textContent).toContain('copy.json');
  fireEvent.click(screen.getByText('Keep my design'));
  expect(useProjectStore.getState().project.vehicle.name).toBe('Working copy');
});

it('offers recovery without overwriting unreadable library data', async () => {
  localStorage.setItem('broken-library', '{');
  resetProjectLibrary({ indexedDB: null, storage: localStorage, storageKey: 'broken-library' });
  render(<StartChooser canResume={false} />);
  act(openProjectDashboard);
  expect(await screen.findByText('Download unreadable library data')).toBeTruthy();
  expect(screen.queryByText(/No saved projects/)).toBeNull();
  expect(localStorage.getItem('broken-library')).toBe('{');
});

it('keeps pins for the tab and warns when preferences cannot be saved', async () => {
  await saveProjectToLibrary('Local');
  render(<StartChooser canResume={false} />);
  act(openProjectDashboard);
  const pin = await screen.findByLabelText('Pin Local');
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
  fireEvent.click(pin);
  expect(screen.getByText(/Pins are temporary/)).toBeTruthy();
  fireEvent.click(screen.getByLabelText('Close'));
  act(openProjectDashboard);
  vi.restoreAllMocks();
  fireEvent.click(await screen.findByLabelText('Unpin Local'));
  expect(screen.queryByText(/Pins are temporary/)).toBeNull();
});

it('announces deletion, restores keyboard focus and omits malformed dates', () => {
  const entry = { id: '1', name: 'Alpha', vehicleName: 'Alpha', savedAt: '', updatedAt: 'broken', sizeBytes: 10, componentCount: 3 };
  const remove = vi.fn();
  render(<ProjectList projects={[entry]} onOpen={vi.fn()} onDelete={remove} />);
  expect(screen.queryByText(/Invalid Date/)).toBeNull();
  const trigger = () => screen.getByLabelText('Delete Alpha from browser library');
  trigger().focus();
  fireEvent.click(trigger());
  expect(screen.getByRole('alert').textContent).toContain('Alpha');
  expect(document.activeElement).toBe(screen.getByText('Cancel'));
  fireEvent.click(screen.getByText('Cancel'));
  expect(document.activeElement).toBe(trigger());
  expect(remove).not.toHaveBeenCalled();
  fireEvent.click(trigger());
  fireEvent.click(screen.getByText('Confirm delete'));
  expect(remove).toHaveBeenCalledWith(entry);
  expect(document.activeElement).toBe(screen.getByRole('searchbox'));
});

it('inspects the timeline from the dashboard without changing unsaved edits', async () => {
  consoleActions.setVehicle({ name: 'Working copy' }, 'Rename');
  const project = useProjectStore.getState().project;
  render(<StartChooser canResume={false} />);
  act(openProjectDashboard);
  fireEvent.click(await screen.findByRole('button', { name: 'Project timeline' }));
  expect(screen.queryByText('Browser library')).toBeNull();
  fireEvent.click(await screen.findByRole('button', { name: /Main.*Variant/ }));
  expect(screen.getByText('Active variant')).toBeTruthy();
  fireEvent.click(screen.getByText('Back to dashboard'));
  expect(screen.getByText('Browser library')).toBeTruthy();
  expect(screen.getByText('Unsaved edits')).toBeTruthy();
  expect(useProjectStore.getState().project).toBe(project);
});

it('discovers team projects alongside legacy copies without rewriting the library', async () => {
  const fixture = (name: string, teamName?: string, owner?: string) => {
    const projectJson = JSON.stringify(teamName
      ? { schemaVersion: '1.15.0', team: { name: teamName, owner, contributors: [], history: [], reviews: [] } }
      : { schemaVersion: '1.14.0' });
    return {
      version: 1, id: name, name, vehicleName: 'Orion', savedAt: '2026-12-01', updatedAt: '2026-12-01',
      componentCount: 1, sizeBytes: projectJson.length, projectJson,
    };
  };
  const stored = JSON.stringify({
    Alpha: fixture('Alpha', 'North', 'Ada'),
    Beta: fixture('Beta', 'South', 'Ada'),
    Gamma: fixture('Gamma', 'North', 'Sam'),
    Legacy: fixture('Legacy'),
  });
  localStorage.setItem(PROJECT_LIBRARY_FALLBACK_KEY, stored);
  render(<StartChooser canResume={false} />);
  act(openProjectDashboard);
  expect(await screen.findByRole('button', { name: /Alpha.*Team: North.*Owner: Ada/ })).toBeTruthy();
  const change = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
  const visible = () => Array.from(document.querySelectorAll('[data-project="library-open"]'), el => el.getAttribute('data-library-id'));
  change('Search saved projects', ' nORTH ');
  expect(visible()).toEqual(['Alpha', 'Gamma']);
  change('Search saved projects', 'ADA');
  expect(visible()).toEqual(['Alpha', 'Beta']);
  change('Search saved projects', '');
  change('Filter by team', 'north');
  change('Filter by owner', 'sam');
  expect(visible()).toEqual(['Gamma']);
  change('Filter by team', 'south');
  expect(screen.getByText(/No matches/)).toBeTruthy();
  change('Filter by team', '');
  change('Filter by owner', '');
  change('Group saved projects', 'teamName');
  expect(visible()).toEqual(['Alpha', 'Gamma', 'Beta', 'Legacy']);
  expect(screen.getByRole('heading', { name: 'No team' })).toBeTruthy();
  fireEvent.click(screen.getByLabelText('Pin Gamma'));
  change('Group saved projects', 'owner');
  expect(visible()).toEqual(['Gamma', 'Alpha', 'Beta', 'Legacy']);
  expect(screen.getByRole('heading', { name: 'Owner · Ada' })).toBeTruthy();
  expect(screen.getByRole('heading', { name: 'No owner' })).toBeTruthy();
  expect(localStorage.getItem(PROJECT_LIBRARY_FALLBACK_KEY)).toBe(stored);
});

it('keeps the start screen available for retry after a failed import', async () => {
  const before = useProjectStore.getState().project;
  render(<StartChooser canResume={false} />);
  act(openStartChooser);
  const picker = await screen.findByLabelText('Import a rocket file');
  fireEvent.change(picker, { target: { files: [new File([], 'empty.json')] } });
  expect(await screen.findByText(/Could not load empty.json/)).toBeTruthy();
  expect(screen.getByLabelText('Import a rocket file')).toBeTruthy();
  expect(useProjectStore.getState().project).toBe(before);
});

it('keeps the start screen short and makes every saved copy searchable in the dashboard', async () => {
  for (const name of ['Delta', 'Charlie', 'Bravo', 'Alpha']) await saveProjectToLibrary(name);
  render(<StartChooser canResume={false} />);
  act(openStartChooser);
  expect(await screen.findByText('Alpha')).toBeTruthy();
  expect(screen.getByText('Bravo')).toBeTruthy();
  expect(screen.getByText('Charlie')).toBeTruthy();
  expect(screen.queryByText('Delta')).toBeNull();
  expect(screen.queryByRole('searchbox')).toBeNull();
  fireEvent.click(screen.getByText('Project dashboard'));
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Delta' } });
  expect(screen.getByText('Delta')).toBeTruthy();
});
