// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useRecoveryNote } from './state/workingSession';
import { App } from './App';
import * as files from './io/files';
import { useProjectStore } from './state/project';
import { readProject } from './formats/projectJson';

const secret = 'PrivateTeam /home/alex/flight.csv alex@example.org';
let broken = true;
vi.mock('./console/Workstation', () => ({
  default: () => {
    if (broken) throw new Error(secret);
    return <div>Ready</div>;
  },
}));

const initial = useProjectStore.getState();
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
beforeEach(() => {
  broken = true;
  useProjectStore.getState().commitStructural('Edit', p => ({ ...p, vehicle: { ...p.vehicle, name: secret } }));
  vi.spyOn(files, 'saveProjectTo').mockResolvedValue({ via: 'browser', name: secret });
});
afterEach(() => {
  cleanup();
  useRecoveryNote.setState(useRecoveryNote.getInitialState(), true);
  vi.restoreAllMocks();
  useProjectStore.setState(initial, true);
});

it('keeps the previous session accessible during repeated render failures', () => {
  useRecoveryNote.setState({ message: 'Earlier copy saved', preserved: {
    reason: 'late', restorable: true, durable: true, count: 1, at: null,
  } });
  render(<App />, { onCaughtError: () => {} });
  const download = screen.getByRole('button', { name: 'Download copy' });
  click('Try again');
  expect(screen.getByRole('button', { name: 'Download copy' })).toBe(download);
  expect(screen.getByRole('button', { name: 'Restore earlier work' })).toBeTruthy();
});

it('only downloads allowlisted diagnostics on request, including after a failed retry', async () => {
  render(<App />, { onCaughtError: () => {} });
  expect(screen.getByRole('alert').textContent).toContain('workstation');
  expect(document.body.textContent).not.toContain(secret);
  click('Try again');
  expect(files.saveProjectTo).not.toHaveBeenCalled();
  click('Download diagnostics');
  await screen.findByText(/Download requested/);
  const [name, content, mime] = vi.mocked(files.saveProjectTo).mock.calls[0];
  expect([name, mime]).toEqual(['astraea-diagnostics.json', 'application/json']);
  expect(JSON.parse(String(content))).toEqual({
    schema: 1, appVersion: __APP_VERSION__, runtime: 'browser', event: 'workstation-render-failure',
    retries: 1, webAssembly: typeof WebAssembly !== 'undefined', webWorkers: typeof Worker !== 'undefined',
  });
  expect(document.body.textContent).not.toContain(secret);
});

it('exports committed work separately and preserves the dirty project, drafts and history on retry', async () => {
  const store = useProjectStore.getState();
  const nose = store.project.vehicle.components.find(c => c.type === 'nosecone')!;
  expect(store.stageComponents('airframe', nose.id, { length: 0.5 })).toBe(true);
  const edited = useProjectStore.getState();
  expect(edited.file.kind).toBe('dirty-unsaved');
  render(<App />, { onCaughtError: () => {} });
  click('Save private project copy');
  await screen.findByText(/Download requested/);
  const [name, content] = vi.mocked(files.saveProjectTo).mock.calls[0];
  expect(name).toBe('recovered.astraea.json');
  expect(readProject(String(content)).vehicle.name).toBe(secret);
  broken = false;
  click('Try again');
  expect(screen.getByText('Ready')).toBeTruthy();
  expect(useProjectStore.getState()).toBe(edited);
  click('Download diagnostics');
  await screen.findByText(/Download requested/);
  click('Dismiss');
  expect(screen.queryByText('Download diagnostics')).toBeNull();
  expect(screen.getByText('Ready')).toBeTruthy();
});

it('handles cancellation and write failures without exposing paths or losing retry', async () => {
  vi.mocked(files.saveProjectTo).mockResolvedValueOnce({ via: 'cancelled', name: null })
    .mockRejectedValueOnce(new Error(secret));
  render(<App />, { onCaughtError: () => {} });
  click('Download diagnostics');
  await screen.findByText('Download cancelled.');
  click('Save private project copy');
  await screen.findByText(/Could not save/);
  expect(document.body.textContent).not.toContain(secret);
  broken = false;
  click('Try again');
  expect(screen.getByText('Ready')).toBeTruthy();
});
