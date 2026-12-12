/** Project-scoped imported overlay archive; chart controls remain local UI state. */
import { create } from 'zustand';
import type { FlightLog } from '../console/evidence/SimFlightOverlay';
import type { FlightRevisionLink } from '../evidence/flightLink';
import { useProjectStore } from './project';

export const useOverlayFlights = create<{ logs: FlightLog[]; setLogs: (update: (logs: FlightLog[]) => FlightLog[]) => void }>((set) => ({
  logs: [],
  setLogs: (update) => set((state) => ({ logs: update(state.logs) })),
}));

export function updateFlightLink(log: FlightLog, link?: FlightRevisionLink): void {
  const { project, editProject } = useProjectStore.getState();
  if (!useOverlayFlights.getState().logs.includes(log)) return;
  const linkedFlights = (project.linkedFlights ?? []).filter(item => item.id !== log.id);
  if (link) linkedFlights.push({ id: log.id, samples: log.samples, link });
  editProject({
    label: link ? 'Link flight to revision' : 'Unlink flight from revision',
    key: 'flight-link:' + log.id + ':' + Date.now(),
    project: { ...project, linkedFlights },
  });
}

// Reconcile file opens, restores and Undo without discarding unlinked session logs.
useProjectStore.subscribe((state, previous) => {
  const replace = state.projectEpoch !== previous.projectEpoch;
  if (!replace && state.project.linkedFlights === previous.project.linkedFlights) return;
  const logs = replace ? [] : useOverlayFlights.getState().logs;
  const saved = new Map(state.project.linkedFlights?.map(item => [item.id, item]));
  const next = logs.map(log => {
    const item = saved.get(log.id);
    if (item && item.samples !== log.samples) return null;
    saved.delete(log.id);
    return { ...log, link: item?.link };
  }).filter(log => log !== null);
  for (const { id, link, samples } of saved.values()) {
    const peak = samples.reduce((best, sample) => sample.altitudeM > best.altitudeM ? sample : best);
    next.push({ id, link, samples, source: link.log.source, sourceText: '', name: link.log.logName,
      apogeeM: peak.altitudeM, apogeeS: peak.timeS });
  }
  useOverlayFlights.setState({ logs: next });
});
