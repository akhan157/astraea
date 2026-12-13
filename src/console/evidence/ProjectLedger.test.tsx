// @vitest-environment jsdom
import { createHash } from 'node:crypto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { resetLedgerIdCounter } from '../../application/evidenceLedger';
import { openProjectJson, serializeProject, useProjectStore } from '../../state/project';
import * as files from '../../io/files';
import { ProjectLedger, recordEvidence } from './ProjectLedger';

beforeEach(() => {
  resetLedgerIdCounter();
  useProjectStore.getState().loadPreset('estesAlpha');
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('allocates distinct IDs after restart and preserves both imports on the next reopen', async () => {
  await recordEvidence('first', 'altimeter-csv', 'one.csv', 1);
  const saved = serializeProject();
  resetLedgerIdCounter();
  openProjectJson(saved);
  await recordEvidence('second', 'gps-gpx', 'two.gpx', 2);
  openProjectJson(serializeProject());
  const { ledger, evidenceRefs } = useProjectStore.getState().project;
  expect(ledger.map(row => row.rawText)).toEqual(['first', 'second']);
  expect(new Set(ledger.map(row => row.id)).size).toBe(2);
  expect(evidenceRefs.map(ref => ref.sourceFile)).toEqual(['one.csv', 'two.gpx']);
});

it.each([
  ['BOM', [0xef, 0xbb, 0xbf, 65], 'A'],
  ['malformed UTF-8', [65, 0xff], 'A\uFFFD'],
] as const)('distinguishes the source checksum from a decoded download after reopen with %s', async (_, bytes, decoded) => {
  const original = new Uint8Array(bytes);
  const hash = createHash('sha256').update(original).digest('hex');
  await recordEvidence(new TextDecoder().decode(original), 'altimeter-csv', 'test.csv', 1, undefined, original);
  openProjectJson(serializeProject());
  const download = vi.spyOn(files, 'downloadText').mockImplementation(() => {});
  render(<ProjectLedger />);
  expect(screen.getByText(`Import SHA-256 ${hash}`)).toBeTruthy();
  expect(screen.getByText(/Downloads re-encode/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Download decoded text' }));
  expect(download).toHaveBeenCalledWith('test.csv.decoded.txt', decoded);
  expect(createHash('sha256').update(new TextEncoder().encode(decoded)).digest('hex')).not.toBe(hash);
});
