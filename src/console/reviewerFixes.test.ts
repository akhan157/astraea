/** What a first-time reviewer hit: a fix button that opened the wrong screen, and a saved project that reopened with no results. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useProjectStore } from '../state/project';
import { useConsoleJobs } from './store';
import { resetConsoleState } from './testFixtures';
import { useSessionStore } from '../state/session';
import { fixOf, goToFix } from './stages/Verify';
import type { Gate } from './data/contract';
import * as projectIo from '../state/projectIo';
import { openSavedAndFly } from './openSaved';

beforeEach(() => { resetConsoleState(); useProjectStore.getState().loadPreset('nasaStudent'); });
afterEach(() => vi.restoreAllMocks());

describe('fixing a failed fin flutter check', () => {
  it('opens Design with the aft fins selected', () => {
    const fix = fixOf({ id: 'flutter', status: 'fail' } as Gate)!;
    expect(fix.stage).toBe('design');
    goToFix(fix.stage, 'flutter');
    const fins = useProjectStore.getState().project.vehicle.components.filter((c) => c.type.endsWith('finset')).at(-1)!;
    expect(useSessionStore.getState().selectedId).toBe(fins.id);
  });
});

describe('opening a saved project', () => {
  it('flies it once, and does not when opening failed', async () => {
    const run = vi.fn(async () => undefined);
    useConsoleJobs.setState({ run } as never);
    const open = vi.spyOn(projectIo, 'openProjectFromLibrary');
    open.mockResolvedValueOnce({ kind: 'error', message: 'no' });
    await openSavedAndFly({ id: 'a', name: 'A' });
    expect(run).not.toHaveBeenCalled();
    open.mockResolvedValueOnce({ kind: 'ok', message: 'yes' });
    await openSavedAndFly({ id: 'a', name: 'A' });
    expect(run).toHaveBeenCalledTimes(1);
  });
});
