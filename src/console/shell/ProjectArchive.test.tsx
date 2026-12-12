// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import * as files from '../../io/files';
import { useProjectStore } from '../../state/project';
import { resetRevisionStoreForTests } from '../../state/revisionStore';
import { resetConsoleState } from '../testFixtures';
import { ProjectMenu } from './ProjectChrome';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
});

it('discloses historical private data and waits for explicit replacement even for a clean project', async () => {
  resetConsoleState();
  resetRevisionStoreForTests();
  useProjectStore.getState().setFile({ kind: 'clean' });
  const before = useProjectStore.getState();
  // jsdom lacks SubtleCrypto. The format tests exercise real SHA-256.
  vi.stubGlobal('crypto', { subtle: { digest: async () => new ArrayBuffer(32) }, randomUUID: () => 'test-id' });
  const save = vi.spyOn(files, 'saveProjectTo').mockResolvedValue({ via: 'browser', name: 'archive.json' });
  render(<ProjectMenu />);
  fireEvent.click(screen.getByLabelText('Project menu'));
  expect(await screen.findByText(/past revisions.*private notes.*raw flight logs.*GPS/)).toBeTruthy();
  fireEvent.click(screen.getByText('Download complete archive…'));
  await screen.findByText(/Check your downloads/);
  const [name, content] = save.mock.calls[0];
  expect(name).toMatch(/\.astraea-archive\.json$/);
  vi.spyOn(files, 'pickFile').mockResolvedValue({ size: content.length, text: async () => content } as File);
  fireEvent.click(screen.getByText('Import complete archive…'));
  const keep = await screen.findByText('Keep my project');
  expect(document.activeElement).toBe(keep);
  expect(screen.getByText(/0 experiment notes/)).toBeTruthy();
  fireEvent.click(keep);
  expect(useProjectStore.getState()).toBe(before);
  fireEvent.click(screen.getByText('Import complete archive…'));
  const confirm = await screen.findByText('Replace project');
  expect(useProjectStore.getState()).toBe(before);
  fireEvent.click(confirm);
  expect(useProjectStore.getState().project.historySlotId).toBe('archive-test-id');
});
