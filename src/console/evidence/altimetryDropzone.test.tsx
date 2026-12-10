// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AltimetryCard } from './AltimetryCard';
import { useProjectStore } from '../../state/project';
import { forgetLoadedLog } from './loadedLog';

beforeEach(() => {
  forgetLoadedLog();
  useProjectStore.getState().newProject();
});

afterEach(() => {
  cleanup();
  forgetLoadedLog();
});

describe('AltimetryCard dropzone ergonomics', () => {
  it('renders a CSV/GPX dropzone banner and ingests dropped CSV files', async () => {
    render(<AltimetryCard />);
    const dropzone = document.querySelector('[data-altimetry-dropzone="true"]') as HTMLElement;
    expect(dropzone).not.toBeNull();
    expect(dropzone.textContent).toMatch(/CSV or GPX/i);

    const csv = 'time_s,altitude_m\n0.0,0.0\n1.0,45.0\n2.0,92.0\n3.0,60.0\n';
    const file = new File([csv], 'launch-log.csv', { type: 'text/csv' });
    // jsdom File may lack arrayBuffer in some setups; ensure it resolves cleanly
    if (typeof file.arrayBuffer !== 'function') {
      Object.defineProperty(file, 'arrayBuffer', { value: async () => new TextEncoder().encode(csv).buffer });
    }

    fireEvent.dragOver(dropzone, { dataTransfer: { files: [file] } });
    expect(dropzone.getAttribute('data-dragging')).toBe('true');

    fireEvent.drop(dropzone, { dataTransfer: { files: [file] } });
    expect(dropzone.hasAttribute('data-dragging')).toBe(false);

    await waitFor(() => {
      expect(screen.getByText(/Loaded: launch-log\.csv/)).toBeTruthy();
      expect(document.querySelector('[data-log-provenance="source"]')?.textContent).toContain('launch-log.csv');
    });
  });
});
