import { describe, expect, it } from 'vitest';
import { useProjectStore } from '../state/project';
import { consoleActions } from './store';

describe('choosing a launch place', () => {
  it('sets one elevation for the flight and the map, and undoes in one step', () => {
    const before = useProjectStore.getState().project;
    consoleActions.setLaunchPlace({ label: 'Gerlach, Nevada, United States', latDeg: 40.65, lonDeg: -119.36, elevationM: 1202 });
    const { project, mission } = useProjectStore.getState();
    expect(project.vehicle.launchSite?.altitudeM).toBe(1202);
    expect(project.workspace.site).toMatchObject({ latDeg: 40.65, lonDeg: -119.36, altitudeASLM: 1202 });
    expect(mission.site).toBe('Gerlach, Nevada, United States');
    useProjectStore.getState().undo();
    expect(useProjectStore.getState().project.vehicle).toBe(before.vehicle);
  });
});
