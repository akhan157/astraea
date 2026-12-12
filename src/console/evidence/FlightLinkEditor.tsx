/**
 * Link one imported flight log to the saved revision that flew and to an
 * existing prediction (an archived flight run). The prediction is frozen into
 * the link, so later edits, reruns or deleted revisions never change it.
 * Reads the revision store through its public state only; never writes it.
 */

import React, { useEffect, useMemo, useState } from 'react';
import { Link2 } from 'lucide-react';
import { useProjectStore } from '../../state/project';
import { useRevisionStore } from '../../state/revisionStore';
import { sha256HexOfText } from '../../evidence/logProvenance';
import { buildFlightLink, linkedRevisionState, predictionKeyMatch, type FlightRevisionLink } from '../../evidence/flightLink';
import type { PredictionSource } from './predictionSources';
import { Select } from '../kit/Controls';
import { C } from '../kit/theme';

export interface LinkableLog {
  id: string;
  name: string;
  source: 'csv' | 'gpx';
  sourceText: string;
  samples: ReadonlyArray<{ timeS: number }>;
}

const selectStyle = { fontSize: 10, background: C.sunken, border: `1px solid ${C.line}`, color: C.fg };
const buttonClass = 'min-h-8 px-3 py-1.5 rounded-md bg-white/5 border border-con-line text-con-fg hover:bg-white/10 text-[10px] font-semibold cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-con-accent disabled:opacity-50 disabled:cursor-not-allowed';

export function keyMatchText(match: FlightRevisionLink['keyMatch']): string {
  if (match === 'matched') return 'prediction inputs match the recorded input key';
  if (match === 'mismatch') return 'prediction inputs differ from this revision';
  return 'this revision recorded no run — the prediction is not verified against it';
}

export function useRevisionChoices() {
  const ledger = useRevisionStore((state) => state.ledger);
  const epoch = useProjectStore(state => state.projectEpoch);
  useEffect(() => { useRevisionStore.getState().syncForCurrentProject(); }, [epoch]);
  return useMemo(() => {
    const variantName = new Map(ledger.variants.map((v) => [v.id, v.name]));
    const revisions = [...ledger.revisions].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return { revisions, variantName };
  }, [ledger]);
}

export function FlightLinkEditor(props: {
  choices: ReturnType<typeof useRevisionChoices>;
  log: LinkableLog;
  link: FlightRevisionLink | null;
  /** True when the log carries link data that failed to parse. */
  unreadable: boolean;
  sources: PredictionSource[];
  onLinked: (link: FlightRevisionLink) => void;
  onUnlink: () => void;
}): React.JSX.Element {
  const { log, link, sources } = props;
  const { revisions, variantName } = props.choices;
  const [open, setOpen] = useState(false);
  const [revisionId, setRevisionId] = useState('');
  const [token, setToken] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmUnlink, setConfirmUnlink] = useState(false);

  const revision = revisions.find((r) => r.id === revisionId) ?? null;
  const source = sources.find((s) => String(s.token) === token) ?? null;
  const pickRevision = (id: string): void => {
    setRevisionId(id);
    const rev = revisions.find((r) => r.id === id);
    const matching = rev?.evidence.linkedRunKey ? sources.find((s) => s.runKey === rev.evidence.linkedRunKey) : undefined;
    setToken(matching ? String(matching.token) : '');
  };

  const submit = async (): Promise<void> => {
    if (!revision || !source) {
      setError('Choose a saved revision and an existing prediction.');
      return;
    }
    setBusy(true);
    try {
      const prediction = source.freeze();
      const sha = log.sourceText ? await sha256HexOfText(log.sourceText) : link?.log.sourceSha256 ?? 'unavailable';
      props.onLinked(buildFlightLink({
        revision,
        variantName: variantName.get(revision.variantId) ?? null,
        prediction,
        log,
        sourceSha256: sha,
        now: new Date().toISOString(),
        replacing: link,
      }));
      setOpen(false);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const state = link ? linkedRevisionState(link, revisions) : null;
  return (
    <div className="space-y-1.5" data-flight-link={log.id}>
      {props.unreadable && (
        <p role="alert" className="text-con-bad">Saved link data for this log is unreadable and is ignored. Link it again to replace it.</p>
      )}
      {link ? (
        <div className="space-y-0.5">
          <p className="text-con-fg inline-flex items-center gap-1"><Link2 className="w-3 h-3 text-con-ok" />
            Flew revision “{link.revision.label}”{link.revision.variantName ? ` · ${link.revision.variantName}` : ''} · predicted by {link.prediction.runLabel}
          </p>
          <p className={link.keyMatch === 'matched' ? 'text-con-dim' : 'text-con-warn'}>{keyMatchText(link.keyMatch)}</p>
          {state === 'missing' && <p className="text-con-warn">Revision is no longer in this project&apos;s history; the frozen prediction is kept.</p>}
          {state === 'changed' && <p className="text-con-bad">Revision content differs from what was linked; the frozen prediction is kept.</p>}
        </div>
      ) : (
        <p className="text-con-dim">Not linked to a revision.</p>
      )}
      {!open && (
        <div className="flex flex-wrap gap-2">
          <button onClick={() => { setOpen(true); setConfirmUnlink(false); }} className="text-con-accent hover:text-con-fg underline underline-offset-2 cursor-pointer" aria-label={`${link ? 'Change link for' : 'Link'} ${log.name}`}>
            {link ? 'Change link' : 'Link to revision'}
          </button>
          {link && !confirmUnlink && (
            <button onClick={() => setConfirmUnlink(true)} className="text-con-dim hover:text-con-bad underline underline-offset-2 cursor-pointer" aria-label={`Unlink ${log.name}`}>Unlink</button>
          )}
          {link && confirmUnlink && (
            <>
              <button onClick={() => { props.onUnlink(); setConfirmUnlink(false); }} className="text-con-bad underline underline-offset-2 cursor-pointer" aria-label={`Confirm unlink ${log.name}`}>Confirm unlink (discards the frozen prediction)</button>
              <button onClick={() => setConfirmUnlink(false)} className="text-con-dim underline underline-offset-2 cursor-pointer">Keep</button>
            </>
          )}
        </div>
      )}
      {open && (
        <div className="p-2 rounded-md border border-con-line space-y-2" role="group" aria-label={`Link ${log.name} to a revision`}>
          {revisions.length === 0 && <p className="text-con-warn">No saved revisions — save a checkpoint in revision history first.</p>}
          {sources.length === 0 && <p className="text-con-warn">No completed flight run with telemetry — run a case in Trajectory first.</p>}
          <label className="block space-y-1">
            <span className="block font-semibold text-con-muted">Revision that flew</span>
            <Select value={revisionId} onChange={pickRevision} ariaLabel="Revision that flew" style={selectStyle}>
              <option value="">— pick —</option>
              {revisions.map((r) => (
                <option key={r.id} value={r.id}>{r.label} · {variantName.get(r.variantId) ?? 'variant'} · {r.createdAt.slice(0, 16).replace('T', ' ')}</option>
              ))}
            </Select>
          </label>
          <label className="block space-y-1">
            <span className="block font-semibold text-con-muted">Prediction</span>
            <Select value={token} onChange={setToken} ariaLabel="Prediction run" style={selectStyle}>
              <option value="">— pick —</option>
              {sources.map((s) => (
                <option key={s.token} value={String(s.token)}>
                  {s.label} · {s.validity}{revision && predictionKeyMatch(revision, s.runKey) === 'matched' ? ' · matching inputs' : ''}
                </option>
              ))}
            </Select>
          </label>
          {revision && source && <p className={predictionKeyMatch(revision, source.runKey) === 'matched' ? 'text-con-dim' : 'text-con-warn'}>{keyMatchText(predictionKeyMatch(revision, source.runKey))}</p>}
          {link && <p className="text-con-dim">The current link is kept in this log&apos;s link history.</p>}
          {error && <p role="alert" className="text-con-bad">{error}</p>}
          <div className="flex gap-2">
            <button onClick={() => void submit()} disabled={busy || !revision || !source} className={buttonClass}>Save link</button>
            <button onClick={() => { setOpen(false); setError(null); }} className={buttonClass}>Cancel</button>
          </div>
        </div>
      )}
    </div>
  );
}
