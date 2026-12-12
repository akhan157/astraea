import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { validateLedgerEntry } from '../application/evidenceLedger';
import { resetConsoleState } from '../console/testFixtures';
import { buildFlightLink } from '../evidence/flightLink';
import { sha256HexOfText } from '../evidence/logProvenance';
import { readProjectArchive, writeProjectArchive } from '../formats/projectArchive';
import { readProject, writeProject } from '../formats/projectJson';
import { MAX_PROJECT_ARCHIVE_BYTES } from '../io/files';
import { exportableProject, useProjectStore } from './project';
import { reviewProjectArchive } from './projectArchive';
import { useAnalysisStore } from './analysis';
import { beginArchiveReview } from './projectIo';
import { configureRevisionStorage, resetRevisionStoreForTests, useRevisionStore } from './revisionStore';

let stored: string | null;
const storage = {
  getItem: () => stored,
  setItem: (_: string, value: string) => { stored = value; },
};
const history = useRevisionStore.getState;
const current = useProjectStore.getState;
const archive = () => writeProjectArchive(exportableProject(), history().ledger);
const asFile = (text: string) => ({ size: text.length, text: async () => text } as File);
const review = (text: string) => reviewProjectArchive(async () => asFile(text));
const createdAt = '2026-01-01T00:00:00.000Z';
const evidence = validateLedgerEntry({ id: 'gps', kind: 'gps-gpx', title: 'Track', rawText: '<gpx>private</gpx>', createdAt });

beforeEach(() => {
  stored = null;
  configureRevisionStorage(storage);
  resetConsoleState();
  resetRevisionStoreForTests();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  configureRevisionStorage(undefined);
});

it('round trips working changes, cases, evidence, links and independent variant histories', async () => {
  const project = exportableProject();
  const revision = history().saveCheckpoint({ label: 'Start', note: 'Private note', project: { ...project, ledger: [evidence] } })!;
  expect(history().createVariant({ name: 'Second' }).ok).toBe(true);
  const samples = [{ timeS: 0, altitudeM: 1 }];
  const link = buildFlightLink({
    revision, variantName: 'Main', now: createdAt, sourceSha256: 'unavailable',
    log: { name: 'track.gpx', source: 'gpx', samples },
    prediction: {
      runToken: 1, runKey: 'key', runLabel: 'Saved', validity: 'UNKNOWN', runFinishedAt: null,
      dragCalibration: null, points: [{ t: 0, alt: 1, vz: null }], events: [], apogeeM: 1, apogeeS: 0,
    },
  });
  current().editProject({ label: 'Working', key: 'work', project: {
    ...project, vehicle: { ...project.vehicle, name: 'Uncommitted name' },
    team: { name: 'Team Blue', owner: 'Kay', contributors: [], history: [], reviews: [
      { id: 'comment-1', revisionId: revision.id, contentHash: revision.contentHash, at: createdAt,
        kind: 'comment', author: 'Kay', body: 'Check the previous note.' },
    ] },
    experimentNotes: [{ id: 'decision', title: 'Decision', body: 'Private text', createdAt, updatedAt: createdAt, revisionId: revision.id }],
    cases: [{ id: 'case', kind: 'flight', createdAt, motorRecordId: project.motorRecords[0].id, summary: { apogeeM: 1 } }],
    linkedFlights: [{ id: 'flight-1', samples, link }], ledger: [evidence],
  } });
  const original = history().ledger;
  const text = await archive();
  const before = current();
  const pending = await review(text);
  expect(pending).toMatchObject({ teamName: 'Team Blue', reviewCount: 1, unsaved: true, notes: 1, cases: 1, logs: 1, evidence: 1, variants: 2, revisions: 2 });
  expect(current()).toBe(before);
  pending!.confirm();
  const copy = current().project;
  expect(copy.vehicle.name).toBe('Uncommitted name');
  expect(copy.team).toEqual(before.project.team);
  expect(copy.experimentNotes?.[0]).toMatchObject({ revisionId: revision.id, body: 'Private text' });
  expect(copy.linkedFlights?.[0].link).toEqual(link);
  expect(copy.ledger).toEqual([evidence]);
  expect(copy.cases[0].id).toBe('case');
  resetRevisionStoreForTests();
  expect(history().ledger.activeVariantId).toBe(original.activeVariantId);
  expect(history().ledger.revisions[0].note).toBe('Private note');
  expect(readProject(history().ledger.revisions[0].projectJson).ledger).toEqual([evidence]);
  expect(history().projectKey).not.toBe(original.projectKey);
  history().saveCheckpoint({ label: 'Local only' });
  (await review(text))!.confirm();
  expect(current().project.historySlotId).not.toBe(copy.historySlotId);
  expect(history().ledger.revisions).toHaveLength(2);
  expect(history().restoreRevision(revision.id, { force: true }).ok).toBe(true);
  expect(history().projectKey).toBe('library:' + current().project.historySlotId);
  await expect(archive()).resolves.toBeTruthy();
});

it('rejects normal files, malformed archives, missing checksums and altered payloads', async () => {
  const raw = JSON.parse(await archive());
  const before = current();
  for (const text of ['{', writeProject(exportableProject()), ...[
    { version: 2 }, { projectJson: '{}' }, { historyJson: '{}' }, { projectSha256: undefined },
    { projectJson: '{}', projectSha256: await sha256HexOfText('{}') },
    { historyJson: '{}', historySha256: await sha256HexOfText('{}') },
  ].map(patch => JSON.stringify({ ...raw, ...patch }))]) {
    await expect(review(text)).rejects.toThrow();
  }
  expect(current()).toBe(before);
  expect(stored).toBeNull();
});

it('rejects oversized files before reading and refuses unavailable crypto', async () => {
  const text = vi.fn();
  await expect(readProjectArchive({ size: MAX_PROJECT_ARCHIVE_BYTES + 1, text })).rejects.toThrow(/64 MiB/);
  expect(text).not.toHaveBeenCalled();
  vi.stubGlobal('crypto', undefined);
  await expect(archive()).rejects.toThrow(/SHA-256/);
});

it.each(['quota', 'blocked', 'corrupt', 'silent'])('keeps the document and history intact on %s storage failure', async failure => {
  history().saveCheckpoint({ label: 'Keep' });
  const pending = await review(await archive());
  if (failure === 'quota') vi.spyOn(storage, 'setItem').mockImplementation(() => { throw new DOMException('quota', 'QuotaExceededError'); });
  if (failure === 'silent') vi.spyOn(storage, 'setItem').mockImplementation(() => {});
  if (failure === 'blocked') configureRevisionStorage(null);
  if (failure === 'corrupt') stored = 'unreadable';
  const previous = [stored, current(), history()];
  expect(() => pending!.confirm()).toThrow(failure === 'quota' ? /too little browser storage/ : undefined);
  expect([stored, current(), history()]).toEqual(previous);
});

it('refuses edits during selection and stale confirmations after review', async () => {
  const text = await archive();
  await expect(reviewProjectArchive(async () => {
    current().loadPreset('estesAlpha');
    return asFile(text);
  })).rejects.toThrow(/changed/);
  const pending = await review(text);
  beginArchiveReview();
  expect(() => pending!.confirm()).toThrow(/another open/);
  const next = await review(text);
  history().saveCheckpoint({ label: 'New' });
  expect(() => next!.confirm()).toThrow(/History changed/);
  const last = await review(text);
  current().stageLedger('trajectory', evidence);
  expect(() => last!.confirm()).toThrow(/staged/);
});

it('blocks confirmation during active analysis and rejects a mismatched history even with valid hashes', async () => {
  const text = await archive();
  const raw = JSON.parse(text);
  const bundle = JSON.parse(raw.historyJson);
  bundle.ledger.projectKey = 'other';
  raw.historyJson = JSON.stringify(bundle);
  raw.historySha256 = await sha256HexOfText(raw.historyJson);
  await expect(review(JSON.stringify(raw))).rejects.toThrow(/different project/);
  const pending = await review(text);
  useAnalysisStore.getState().start('flight', 'running');
  expect(() => pending!.confirm()).toThrow(/running/);
  expect(stored).toBeNull();
});

it('rebuilds history in empty storage with evidence removed from the working copy', async () => {
  const project = exportableProject();
  history().saveCheckpoint({ label: 'Original', project: { ...project, ledger: [evidence] } });
  expect(history().createVariant({ name: 'Alternate' }).ok).toBe(true);
  const text = await archive();

  stored = null;
  current().loadPreset('estesAlpha');
  resetRevisionStoreForTests();
  const pending = await review(text);
  expect(stored).toBeNull();
  pending!.confirm();
  resetRevisionStoreForTests();
  expect(current().project.vehicle.name).toBe(project.vehicle.name);
  expect(current().project.ledger).toEqual([]);
  expect(history().ledger.variants.map(v => v.name)).toEqual(['Main', 'Alternate']);
  expect(readProject(history().ledger.revisions[0].projectJson).ledger).toEqual([evidence]);
});
