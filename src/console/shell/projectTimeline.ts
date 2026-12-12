import type { ProjectRevisionLedger } from '../../application/revisions';
import { describeEngineIdentity } from '../../engine/identity';
import type { ProjectEnvelope } from '../../formats/projectJson';

interface ExperimentNote {
  id: string;
  createdAt: string;
  updatedAt: string;
  title: string;
  body: string;
  revisionId?: string;
  linkedFlightId?: string;
  evidenceId?: string;
  caseId?: string;
}

export type TimelineProject = ProjectEnvelope & { experimentNotes?: ExperimentNote[] };
export const recordTypes = {
  variant: 'Variant', revision: 'Checkpoint', case: 'Saved case', flight: 'Linked flight',
  ledger: 'Evidence ledger', reference: 'Evidence reference', note: 'Experiment note',
};
type Kind = keyof typeof recordTypes;
export type TimelineSelection = { kind: Kind; id: string };
interface Entry extends TimelineSelection {
  date: string;
  title: string;
  details: string[];
  provenance: string[];
  variants: string[];
  links: TimelineSelection[];
}

export function buildTimeline(project: TimelineProject, history: ProjectRevisionLedger) {
  const entries: Entry[] = [];
  const index = new Map<string, Entry>();
  const byRun = new Map<string, Set<string>>();
  const runRevisions = new Map<string, string[]>();
  const byEvidence = new Map<string, Set<string>>();
  function associate(map: Map<string, Set<string>>, key: string | null, variant: string) {
    if (!key) return;
    if (!map.has(key)) map.set(key, new Set());
    map.get(key)!.add(variant);
  }
  function add(kind: Kind, id: string, date: string, title: string, variants: Iterable<string>,
    details: (string | undefined | null)[], provenance: (string | undefined)[] = []) {
    const entry: Entry = {
      kind, id, date, title: title || id, variants: [...new Set(variants)], links: [],
      details: details.filter((s): s is string => !!s),
      provenance: provenance.filter((s): s is string => !!s),
    };
    entries.push(entry);
    index.set(kind + ':' + id, entry);
    return (kind: Kind, id?: string | null) => {
      if (id) entry.links.push({ kind, id });
    };
  }

  for (const v of history.variants) {
    const link = add('variant', v.id, v.createdAt, v.name, [v.id],
      [v.id === history.activeVariantId ? 'Active variant' : undefined, v.description]);
    link('variant', v.parentVariantId);
    link('revision', v.branchedFromRevisionId);
    link('revision', v.headRevisionId);
  }
  const ledgerIds = new Set(project.ledger.map(entry => entry.id));
  for (const r of history.revisions) {
    const e = r.evidence;
    associate(byRun, e.linkedRunKey, r.variantId);
    if (e.linkedRunKey) {
      const revisions = runRevisions.get(e.linkedRunKey) ?? [];
      revisions.push(r.id);
      runRevisions.set(e.linkedRunKey, revisions);
    }
    const link = add('revision', r.id, r.createdAt, r.label, [r.variantId],
      [r.note, r.vehicleName, `${e.savedCaseCount} saved cases · ${e.ledgerCount} ledger entries at capture`],
      ['Flight model: ' + e.flightModelId, 'Aero model: ' + e.aeroModelId, 'Content hash: ' + r.contentHash,
        e.engineIdentity ? describeEngineIdentity(e.engineIdentity) : 'Engine identity unknown']);
    link('variant', r.variantId);
    link('revision', r.parentId);
    for (const ref of e.evidenceRefs) {
      associate(byEvidence, ref.id, r.variantId);
      link(ledgerIds.has(ref.id) ? 'ledger' : 'reference', ref.id);
    }
  }
  for (const { id, link: flight } of project.linkedFlights ?? []) {
    const { log, revision, keyMatch, prediction } = flight;
    const link = add('flight', id, flight.linkedAt, log.logName, [revision.variantId],
      [revision.label, revision.variantName, `${log.source.toUpperCase()} · ${log.sampleCount} samples`, `Prediction key: ${keyMatch}`],
      ['Source SHA-256: ' + log.sourceSha256, 'Checkpoint hash: ' + revision.contentHash]);
    link('revision', revision.revisionId);
    link('variant', revision.variantId);
    if (keyMatch === 'matched') associate(byRun, prediction.runKey, revision.variantId);
  }
  // Run keys identify shared inputs, not exclusive ownership. Keep every match.
  for (const c of project.cases) {
    const key = c.inputs?.inputKey ?? c.summary?.inputKey;
    const name = c.summary?.name ?? c.summary?.label ?? c.inputs?.vehicle.name;
    const link = add('case', c.id, c.createdAt, name ? `${name} · ${c.id}` : c.id,
      typeof key === 'string' ? byRun.get(key) ?? [] : [],
      [c.kind, c.inputs?.motorRecord.motor.designation ?? c.motorRecordId,
        typeof key === 'string' && byRun.has(key) ? 'Variants matched by recorded input key' : undefined,
        c.inputs ? 'Inputs archived' : 'Inputs unavailable', c.summary?.terminationReason?.toString()],
      [c.engineIdentity ? describeEngineIdentity(c.engineIdentity) : 'Engine identity unknown']);
    if (typeof key === 'string') {
      for (const id of runRevisions.get(key) ?? []) link('revision', id);
    }
  }
  for (const e of project.ledger) {
    const variants = [...(byRun.get(e.linkedRunKey ?? '') ?? []), ...(byEvidence.get(e.id) ?? [])];
    const link = add('ledger', e.id, e.createdAt, e.title, variants,
      [e.kind, e.review, e.sourceFileName, e.note, e.sampleCount == null ? undefined : `${e.sampleCount} samples`, e.unitsNote, ...e.processingSteps],
      ['Source SHA-256: ' + e.sha256Hex]);
    for (const id of runRevisions.get(e.linkedRunKey ?? '') ?? []) link('revision', id);
  }
  for (const e of project.evidenceRefs) {
    // The project exporter also creates references for full ledger entries.
    if (ledgerIds.has(e.id)) continue;
    add('reference', e.id, e.createdAt, e.sourceFile || e.id, byEvidence.get(e.id) ?? [],
      [e.kind, 'Reference only · missing ledger entry'], ['Source SHA-256: ' + (e.checksumSha256 ?? 'unknown')]);
  }
  for (const n of project.experimentNotes ?? []) {
    const link = add('note', n.id, n.createdAt, n.title, [], [n.body, n.updatedAt !== n.createdAt ? 'Edited ' + n.updatedAt : undefined]);
    link('revision', n.revisionId);
    link('flight', n.linkedFlightId);
    link('case', n.caseId);
    link(index.has('ledger:' + n.evidenceId) ? 'ledger' : 'reference', n.evidenceId);
  }

  const rows = entries.map(entry => {
    const links = entry.links.map(({ kind, id }) => {
      const target = index.get(kind + ':' + id);
      return { kind, id, target, label: recordTypes[kind] + ' · ' + (target?.title ?? id) };
    });
    const variants = entry.kind === 'note'
      ? [...new Set(links.flatMap(l => l.target?.variants ?? []))] : entry.variants;
    const names = variants.map(id => index.get('variant:' + id)?.title ?? 'Missing variant · ' + id);
    const time = Date.parse(entry.date);
    const day = Number.isFinite(time) ? new Date(time).toISOString().slice(0, 10) : 'Unknown date';
    const search = [recordTypes[entry.kind], entry.id, entry.title, day, ...names, ...entry.details, ...entry.provenance,
      ...links.map(l => (l.target ? '' : 'Missing ') + l.label + ' ' + l.id)].join(' ').toLowerCase();
    return { ...entry, links, variants, names, search, day, time: Number.isFinite(time) ? time : -Infinity };
  });
  return rows.sort((a, b) => b.time - a.time);
}
