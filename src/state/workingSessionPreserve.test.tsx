// @vitest-environment jsdom
/**
 * Review v1.0.0 §2: a recovery read that completes after the startup timeout
 * must not be destroyed by the next flush (including the pagehide flush).
 * It is kept as a separate recoverable copy until the user resolves it.
 */
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import {
  captureWorkingSession,
  discardPreservedWorkingSession,
  restorePreservedWorkingSession,
  startWorkingSession,
  startWorkingSessionBeforeMount,
  workingSessionSlot,
  useRecoveryNote,
  WORKING_SESSION_KEY,
  WORKING_SESSION_PRESERVED_KEY,
} from './workingSession';
import { exportableProject, useProjectStore } from './project';
import { useAnalysisStore } from './analysis';
import { useSessionStore } from './session';
import { createIndexedDbBackend } from '../formats/projectStorage';
import type { ProjectBackend } from '../formats/projectJson';
import { WorkingSessionNote } from '../App';

type Controller = Awaited<ReturnType<typeof startWorkingSession>>;
const controllers: Controller[] = [];
let factory: IDBFactory;
const main = () => createIndexedDbBackend(WORKING_SESSION_KEY, factory);
const preservedSlot = () => createIndexedDbBackend(WORKING_SESSION_PRESERVED_KEY, factory);

function rename(name: string): void {
  const store = useProjectStore.getState();
  store.editProject({ label: `Rename ${name}`, key: `rename:${name}`, project: { ...store.project, vehicle: { ...store.project.vehicle, name } } });
}

/** Write a previous session's recovery record named `name`, then reset to a fresh project. */
async function previousSession(name: string): Promise<string> {
  useProjectStore.getState().newProject();
  rename(name);
  const slot = workingSessionSlot(main());
  await slot.load();
  await slot.save(captureWorkingSession());
  useProjectStore.getState().newProject();
  return (await main().read())!;
}

/** A backend whose first read is held until `release()`. */
function slowRead(inner: ProjectBackend) {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const backend: ProjectBackend = { read: async () => { await gate; return inner.read(); }, update: (next) => inner.update(next) };
  return { backend, release };
}

const preservedEntries = async (): Promise<Array<{ reason: string; text: string }>> => {
  const raw = await preservedSlot().read();
  return raw === null ? [] : JSON.parse(raw).entries;
};

beforeEach(() => {
  factory = new IDBFactory();
  useProjectStore.getState().newProject();
  useAnalysisStore.getState().reset();
  useSessionStore.setState({ notices: [], history: [] });
  useRecoveryNote.setState({ message: null, preserved: null });
});

afterEach(() => {
  controllers.splice(0).forEach((c) => c.stop());
  cleanup();
  vi.useRealTimers();
});

describe('late recovery after the startup timeout', () => {
  it('mounts at the timeout, keeps the late record separately, and only then lets pagehide overwrite the slot', async () => {
    const previous = await previousSession('Previous session rocket');
    const { backend, release } = slowRead(main());
    let session: Promise<Controller> | null = null;
    let mounted = false;
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const boot = startWorkingSessionBeforeMount(() => { mounted = true; }, 3000, (canRestore) => {
      session = startWorkingSession(backend, 20, canRestore, { preserved: preservedSlot() });
      return session;
    });
    await vi.advanceTimersByTimeAsync(3000);
    await boot;
    expect(mounted).toBe(true);
    vi.useRealTimers();

    // The user starts working, then the stalled read completes.
    rename('New work after mount');
    release();
    const controller = await session!;
    controllers.push(controller);
    expect(exportableProject().vehicle.name).toBe('New work after mount');
    expect(useRecoveryNote.getState().message).toMatch(/arrived after you started working.*kept as a separate copy/);
    expect(useRecoveryNote.getState().preserved).toMatchObject({ reason: 'late', restorable: true, durable: true, count: 1 });

    // Leaving the page flushes this tab's work; the previous session survives separately.
    window.dispatchEvent(new Event('pagehide'));
    await controller.flush();
    expect(await main().read()).not.toBe(previous);
    expect(JSON.parse((await main().read())!).project).toContain('New work after mount');
    const kept = await preservedEntries();
    expect(kept).toHaveLength(1);
    expect(kept[0]).toMatchObject({ reason: 'late', text: previous });
  });

  it('never overwrites the only stored copy when a separate copy cannot be written', async () => {
    const previous = await previousSession('Only copy');
    const failing: ProjectBackend = { read: () => null, update: () => { throw new Error('QuotaExceededError'); } };
    const controller = await startWorkingSession(main(), 20, () => false, { preserved: failing });
    controllers.push(controller);
    expect(useRecoveryNote.getState().message).toMatch(/automatic recovery is paused/);
    expect(useRecoveryNote.getState().preserved).toMatchObject({ durable: false, restorable: true });
    rename('Edits after mount');
    window.dispatchEvent(new Event('pagehide'));
    expect(await controller.flush()).toBe(false);
    expect(await main().read()).toBe(previous);

    // Resolving it (discard) resumes recovery writes.
    await discardPreservedWorkingSession();
    expect(useRecoveryNote.getState().preserved).toBeNull();
    await controller.flush();
    expect(JSON.parse((await main().read())!).project).toContain('Edits after mount');
  });

  it('records edits made before the late read finished, after preserving the old record', async () => {
    const previous = await previousSession('Old');
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    rename('Typed during the stall');
    const controller = await startWorkingSession(main(), 20, () => false, { preserved: preservedSlot() });
    controllers.push(controller);
    await vi.advanceTimersByTimeAsync(20);
    await controller.flush();
    vi.useRealTimers();
    expect(JSON.parse((await main().read())!).project).toContain('Typed during the stall');
    expect((await preservedEntries())[0].text).toBe(previous);
  });

  it('restores the kept copy on request and keeps the replaced work as a copy', async () => {
    await previousSession('Earlier work');
    const controller = await startWorkingSession(main(), 20, () => false, { preserved: preservedSlot() });
    controllers.push(controller);
    rename('Current work');
    render(<WorkingSessionNote />);
    fireEvent.click(screen.getByRole('button', { name: 'Restore earlier work' }));
    await waitFor(() => expect(exportableProject().vehicle.name).toBe('Earlier work'));
    expect(useRecoveryNote.getState().message).toMatch(/^Restored working session.*replaced is kept as a copy/);
    const kept = await preservedEntries();
    expect(kept).toHaveLength(1);
    expect(kept[0].reason).toBe('replaced');
    expect(JSON.parse(kept[0].text).project).toContain('Current work');
    await restorePreservedWorkingSession();
    expect(exportableProject().vehicle.name).toBe('Current work');
  });

  it('offers an unresolved copy again on the next start until it is discarded', async () => {
    const previous = await previousSession('Unresolved');
    const first = await startWorkingSession(main(), 20, () => false, { preserved: preservedSlot() });
    first.stop();
    useRecoveryNote.setState({ message: null, preserved: null });
    useSessionStore.setState({ notices: [], history: [] });
    const second = await startWorkingSession(main(), 20, () => true, { preserved: preservedSlot() });
    controllers.push(second);
    expect(useRecoveryNote.getState().preserved).toMatchObject({ count: 1, restorable: true });
    useProjectStore.getState().newProject();
    expect(useRecoveryNote.getState().message).toMatch(/still has a copy/);
    expect(useRecoveryNote.getState().preserved?.count).toBe(1);
    await discardPreservedWorkingSession();
    expect(await preservedEntries()).toEqual([]);
    expect(previous).toBeTruthy();
  });
});

describe('interrupted preserved restores', () => {
  it('keeps existing staged edits and the recovery entry until the user resolves them', async () => {
    await startEdited();
    expect(useProjectStore.getState().stageWorkspace('trajectory', { motorId: 'draft-only' })).toBe(true);
    await restorePreservedWorkingSession();
    expect(useProjectStore.getState().drafts.trajectory.workspace?.motorId).toBe('draft-only');
    expect(useRecoveryNote.getState().message).toMatch(/staged edits/);
    expect(useRecoveryNote.getState().preserved?.restorable).toBe(true);
  });

  async function startEdited(mainBackend = main(), preservedBackend = preservedSlot()) {
    const previous = await previousSession('Earlier recovery');
    const controller = await startWorkingSession(mainBackend, 60_000, () => false, { preserved: preservedBackend });
    controllers.push(controller);
    rename('Outgoing edit');
    expect(await controller.flush()).toBe(true);
    return { controller, previous };
  }

  function gatedWrite(inner: ProjectBackend) {
    let release!: () => void;
    let entered!: () => void;
    let paused = false;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const started = new Promise<void>(resolve => { entered = resolve; });
    const backend: ProjectBackend = {
      read: () => inner.read(),
      async update(change) {
        if (paused) { entered(); await gate; }
        await inner.update(change);
      },
    };
    return { backend, started, release, pause: () => { paused = true; } };
  }

  it('keeps both sessions when the main write fails and retries without piling up backups', async () => {
    const raw = main();
    let blocked = false;
    const backend: ProjectBackend = { read: () => raw.read(), update(change) {
      if (blocked) throw new DOMException('quota', 'QuotaExceededError');
      return raw.update(change);
    } };
    const { controller, previous } = await startEdited(backend);
    blocked = true;
    await restorePreservedWorkingSession();
    await restorePreservedWorkingSession();
    expect(await controller.flush()).toBe(false);
    expect(exportableProject().vehicle.name).toBe('Outgoing edit');
    expect((await workingSessionSlot(raw).load())?.project.vehicle.name).toBe('Outgoing edit');
    expect(await preservedEntries()).toEqual([
      expect.objectContaining({ reason: 'replaced', text: expect.stringContaining('Outgoing edit') }),
      expect.objectContaining({ reason: 'late', text: previous }),
    ]);

    blocked = false;
    await restorePreservedWorkingSession();
    blocked = true;
    expect(await controller.flush()).toBe(false);
    controller.stop();
    expect((await workingSessionSlot(raw).load())?.project.vehicle.name).toBe('Earlier recovery');
    expect(await preservedEntries()).toEqual([
      expect.objectContaining({ reason: 'replaced', text: expect.stringContaining('Outgoing edit') }),
    ]);
  });

  it('keeps the only durable copy when separate recovery storage is unavailable', async () => {
    const previous = await previousSession('Only durable copy');
    const controller = await startWorkingSession(main(), 60_000, () => false);
    controllers.push(controller);
    rename('Work in this tab');
    await restorePreservedWorkingSession();
    expect(exportableProject().vehicle.name).toBe('Work in this tab');
    expect(await main().read()).toBe(previous);
    expect(useRecoveryNote.getState().preserved).toMatchObject({ restorable: true });
  });

  it.each(['backup', 'main commit'])('keeps newer editor work during the %s', async phase => {
    const gate = gatedWrite(phase === 'backup' ? preservedSlot() : main());
    const { controller, previous } = await (phase === 'backup' ? startEdited(main(), gate.backend) : startEdited(gate.backend));
    gate.pause();
    const restoring = restorePreservedWorkingSession();
    await gate.started;
    rename('Edited while restoring');
    await discardPreservedWorkingSession();
    gate.release();
    await restoring;
    expect(exportableProject().vehicle.name).toBe('Edited while restoring');
    expect(useProjectStore.getState().past).toHaveLength(2);
    expect(await controller.flush()).toBe(true);
    expect((await workingSessionSlot(main()).load())?.project.vehicle.name).toBe('Edited while restoring');
    expect(await preservedEntries()).toContainEqual(expect.objectContaining({ text: previous }));
  });

  it('leaves an intervening studio draft open', async () => {
    const gate = gatedWrite(preservedSlot());
    const { previous } = await startEdited(main(), gate.backend);
    gate.pause();
    const restoring = restorePreservedWorkingSession();
    await gate.started;
    expect(useProjectStore.getState().stageWorkspace('trajectory', { motorId: 'draft-motor' })).toBe(true);
    gate.release();
    await restoring;
    expect(exportableProject().vehicle.name).toBe('Outgoing edit');
    expect(useProjectStore.getState().drafts.trajectory.workspace?.motorId).toBe('draft-motor');
    expect(await preservedEntries()).toContainEqual(expect.objectContaining({ text: previous }));
  });

  it('survives a controller stop during the main commit with the outgoing edit separately durable', async () => {
    const gate = gatedWrite(main());
    const { controller, previous } = await startEdited(gate.backend);
    gate.pause();
    const restoring = restorePreservedWorkingSession();
    await gate.started;
    controller.stop();
    gate.release();
    await restoring;
    expect(exportableProject().vehicle.name).toBe('Outgoing edit');
    expect((await workingSessionSlot(main()).load())?.project.vehicle.name).toBe('Earlier recovery');
    expect(await preservedEntries()).toEqual([
      expect.objectContaining({ reason: 'replaced', text: expect.stringContaining('Outgoing edit') }),
      expect.objectContaining({ reason: 'late', text: previous }),
    ]);
  });

  it.each(['backup', 'cleanup'])('preserves both sessions when the preserved %s write fails', async phase => {
    const raw = preservedSlot();
    let writes = 0;
    const backend: ProjectBackend = { read: () => raw.read(), update(change) {
      if (++writes === (phase === 'backup' ? 2 : 3)) throw new Error('quota');
      return raw.update(change);
    } };
    const { previous } = await startEdited(main(), backend);
    await restorePreservedWorkingSession();
    const expected = phase === 'backup' ? 'Outgoing edit' : 'Earlier recovery';
    expect(exportableProject().vehicle.name).toBe(expected);
    expect((await workingSessionSlot(main()).load())?.project.vehicle.name).toBe(expected);
    const copies = await preservedEntries();
    expect(copies).toContainEqual(expect.objectContaining({ text: previous }));
    if (phase === 'cleanup') expect(copies).toContainEqual(expect.objectContaining({ text: expect.stringContaining('Outgoing edit') }));
  });
});

describe('unreadable recovery record', () => {
  it('keeps the exact unreadable bytes before the next save replaces them', async () => {
    await main().update(() => '{ truncated recovery');
    const controller = await startWorkingSession(main(), 20, () => true, { preserved: preservedSlot() });
    controllers.push(controller);
    expect(useSessionStore.getState().notices).toHaveLength(1);
    expect(useRecoveryNote.getState().preserved).toMatchObject({ reason: 'unreadable', restorable: false, durable: true });
    rename('Fresh work');
    await controller.flush();
    expect(JSON.parse((await main().read())!).project).toContain('Fresh work');
    expect(await preservedEntries()).toEqual([expect.objectContaining({ reason: 'unreadable', text: '{ truncated recovery' })]);
  });

  it('pauses writes rather than overwrite unreadable bytes when no separate slot exists', async () => {
    await main().update(() => '{ truncated recovery');
    const controller = await startWorkingSession(main(), 20, () => true);
    controllers.push(controller);
    rename('Fresh work');
    await controller.flush();
    expect(await main().read()).toBe('{ truncated recovery');
  });
});
