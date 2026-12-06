/**
 * The wind a 6-DOF flight flies.
 *
 * By default the engine flies the surface wind (speed + direction from the
 * launch options) with its own power-law shear. When the workspace opts in
 * (`windModel: 'profile'`) the saved wind profile is flown instead, at every
 * altitude: the fetched forecast sounding when one is saved, otherwise the
 * manual table. This is the single derivation used for dispatch, run identity
 * and archive validation, so the three cannot disagree.
 */
import type { ProjectSnapshot } from '../formats/projectJson';
import type { Workspace } from './workspace';
import { WEATHER_SNAPSHOT_IDS } from './weatherSnapshots';

/** `[altitude m ASL, speed m/s, direction the wind blows FROM, deg]`. */
export type WindTableRow = [number, number, number];

interface LayerLike { altitudeM: number; speedMs: number; directionFromDeg: number }

function layersOf(snapshots: ReadonlyArray<ProjectSnapshot>, id: string): LayerLike[] {
  const snap = snapshots.find((s) => s.id === id && s.kind === 'weather');
  return snap ? (snap.data as LayerLike[]) : [];
}

/** Engine wind table from layers: sorted by altitude, duplicates dropped (first kept). */
export function windTableOf(layers: ReadonlyArray<LayerLike>): WindTableRow[] {
  const rows = layers
    .filter((l) => [l.altitudeM, l.speedMs, l.directionFromDeg].every(Number.isFinite) && l.speedMs >= 0)
    .map((l): WindTableRow => [l.altitudeM, l.speedMs, ((l.directionFromDeg % 360) + 360) % 360])
    .sort((a, b) => a[0] - b[0]);
  return rows.filter((row, i) => i === 0 || row[0] > rows[i - 1][0]);
}

/** Which saved profile a profile-wind flight uses, or null when none is saved. */
export function flightWindSource(snapshots: ReadonlyArray<ProjectSnapshot>): 'forecast' | 'manual' | null {
  if (layersOf(snapshots, WEATHER_SNAPSHOT_IDS.forecast).length > 0) return 'forecast';
  if (layersOf(snapshots, WEATHER_SNAPSHOT_IDS.manual).length > 0) return 'manual';
  return null;
}

/**
 * The wind table a flight sends, or undefined when it flies the surface wind
 * (the default, or a profile opt-in with no saved profile).
 */
export function flightWindTable(
  workspace: Pick<Workspace, 'windModel'>,
  snapshots: ReadonlyArray<ProjectSnapshot>,
): WindTableRow[] | undefined {
  if (workspace.windModel !== 'profile') return undefined;
  const source = flightWindSource(snapshots);
  if (source === null) return undefined;
  const table = windTableOf(layersOf(snapshots, WEATHER_SNAPSHOT_IDS[source]));
  return table.length > 0 ? table : undefined;
}

/** Run-identity suffix for a flown wind table ('' for the surface wind). */
export function windKeySuffix(table: ReadonlyArray<WindTableRow> | undefined): string {
  return table === undefined ? '' : `|wind:${JSON.stringify(table)}`;
}
