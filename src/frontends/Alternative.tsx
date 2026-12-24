/** The alternative front ends, each its own download. */
import { lazy } from 'react';
import type { FrontendId } from './select';

const Studio = lazy(() => import('./studio/Studio'));
const Studio2 = lazy(() => import('./studio2/Studio2'));
const Studio3 = lazy(() => import('./studio3/Studio3'));
const Studio4 = lazy(() => import('./studio4/Studio4'));
const Astra = lazy(() => import('./astra/Astra'));
const Neon = lazy(() => import('./neon/Neon'));
const Neon2 = lazy(() => import('./neon2/Neon2'));
const Neon3 = lazy(() => import('./neon3/Neon3'));
const Neon4 = lazy(() => import('./neon4/Neon4'));
const Flightline = lazy(() => import('./flightline/Flightline'));
const Bench = lazy(() => import('./bench/Bench'));
const Logbook = lazy(() => import('./logbook/Logbook'));

const ALL = { studio: Studio, studio2: Studio2, studio3: Studio3, studio4: Studio4, astra: Astra, neon: Neon, neon2: Neon2, neon3: Neon3, neon4: Neon4, flightline: Flightline, bench: Bench, logbook: Logbook };

export default function Alternative({ id }: { id: Exclude<FrontendId, 'current'> }) {
  const Chosen = ALL[id];
  return <Chosen />;
}
