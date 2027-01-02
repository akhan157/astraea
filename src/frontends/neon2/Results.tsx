/** Results with one row per number. Where a number comes from opens under it; how apogee was worked out is written out once below the table. */
import {
  CandidateFlight, FlightChrome, FlightNotices, FlightRunError, NoFlightYet, ResultsTable, RunConfidence, RunScopeNotes, RunValidity,
} from '../../console/stages/Flight';
import { RunSummaryStrip } from '../../console/stages/RunSummary';
import { useFreshness } from '../../console/hooks';
import { useShownRun } from '../tools';

export function Results() {
  const stale = useFreshness('flight').state === 'stale';
  const { run, candidate } = useShownRun();
  if (candidate) return <div className="space-y-3 p-3"><CandidateFlight /></div>;
  if (!run) return <><FlightChrome compact={false} /><FlightRunError /><NoFlightYet /></>;
  const basis = run.summary.apogee.reason;
  return (
    <>
      <div className="px-3 pt-2.5"><RunSummaryStrip run={run} stale={stale} /></div>
      <FlightChrome compact={false} findings={false} />
      <FlightNotices run={run} />
      <div className="flex flex-wrap items-center gap-3 px-3 py-2">{!stale && <RunValidity run={run} />}<RunConfidence run={run} /></div>
      <div className="grid grid-cols-2 gap-3 px-3 pb-3"><RunScopeNotes run={run} /></div>
      <ResultsTable run={run} compact />
      {basis && <p className="nn-basis"><strong>How apogee was worked out.</strong> {basis}</p>}
    </>
  );
}
