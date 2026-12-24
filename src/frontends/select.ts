/**
 * Which front end is on screen, over the same project, engine and storage.
 * Two are offered: the current workstation and Flightline. The earlier
 * takes stay reachable by address only (`?ui=studio4`, `?ui=neon3` and so on).
 * Switching never reloads, so open work and results carry across.
 */
import { create } from 'zustand';

export type FrontendId = 'current' | 'studio' | 'studio2' | 'studio3' | 'studio4' | 'astra' | 'neon' | 'neon2' | 'neon3' | 'neon4' | 'flightline' | 'bench' | 'logbook';

export const FRONTENDS: { id: FrontendId; label: string; title: string }[] = [
  { id: 'current', label: 'Current', title: 'The current Astraea workstation' },
  { id: 'flightline', label: 'Flightline', title: 'The new version: ordered steps from design to launch, with a picture beside the tools and a new 3D flight' },
  { id: 'studio', label: 'Studio', title: 'The rocket fills the window; tools open when you ask' },
  { id: 'studio2', label: 'Studio 2', title: 'Studio, with the left menu split into eleven ordered steps' },
  { id: 'studio3', label: 'Studio 3', title: 'Studio, with its steps in the order rocketry teams work' },
  { id: 'studio4', label: 'Studio 4', title: 'Studio 3, showing what each run changed, with roomier tool panels' },
  { id: 'astra', label: 'Astra', title: 'Astra\'s take: a labelled workflow and its tools on the left, the rocket always on the right' },
  { id: 'neon', label: 'Neon', title: 'Neon\'s take: fourteen named steps on the left, the rocket and a strip of key numbers on the right' },
  { id: 'neon2', label: 'Neon 2', title: 'Neon, showing what each run changed, with shorter results' },
  { id: 'neon3', label: 'Neon 3', title: 'Neon 2, with the rocket only where you shape it and full-width tools everywhere else' },
  { id: 'neon4', label: 'Neon 4', title: 'Neon 3, with the picture that fits each tool, the goal beside the checks, and packing apart from descent' },
  { id: 'bench', label: 'Bench', title: 'Every tool one click away, around the 3D view' },
  { id: 'logbook', label: 'Logbook', title: 'The rocket as one live, printable document' },
];

const OFFERED: readonly FrontendId[] = ['current', 'flightline'];
/** The versions to choose between, plus the one on screen if it was opened by address. */
export const offeredFrontends = (now: FrontendId) => FRONTENDS.filter((f) => OFFERED.includes(f.id) || f.id === now);

const KEY = 'astraea.frontend';
/** The address wins, then the version chosen last time. */
export function chosenFrontend(search: string, remembered: string | null): FrontendId {
  const asked = new URLSearchParams(search).get('ui');
  if (asked === 'neon5') return 'flightline'; // its name while it was being built
  return FRONTENDS.find((f) => f.id === asked)?.id ?? OFFERED.find((id) => id === remembered) ?? 'current';
}

function initial(): FrontendId {
  if (typeof window === 'undefined') return 'current';
  let remembered: string | null = null;
  try { remembered = window.localStorage.getItem(KEY); } catch { /* storage may be blocked */ }
  return chosenFrontend(window.location.search, remembered);
}

export const useFrontend = create<{ id: FrontendId }>(() => ({ id: initial() }));

export function setFrontend(id: FrontendId): void {
  const url = new URL(window.location.href);
  if (id === 'current') url.searchParams.delete('ui'); else url.searchParams.set('ui', id);
  window.history.replaceState(window.history.state, '', url);
  try { if (OFFERED.includes(id)) window.localStorage.setItem(KEY, id); } catch { /* remembered only when storage works */ }
  useFrontend.setState({ id });
}
