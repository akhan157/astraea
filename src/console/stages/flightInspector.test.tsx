// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { FlightInspector } from './Flight';
import { resetConsoleState } from '../testFixtures';
import { useSessionStore } from '../../state/session';

beforeEach(() => {
  resetConsoleState();
  useSessionStore.getState().setStage('flight');
});

afterEach(cleanup);

describe('Flight inspector launch settings', () => {
  it('exposes live editable launch conditions, target apogee, and launch site directly in Flight', () => {
    render(<FlightInspector />);
    expect(screen.getByText('Launch conditions')).toBeTruthy();
    expect(screen.getByText('Target apogee')).toBeTruthy();
    expect(screen.getByText('Rail length (guide travel)')).toBeTruthy();
    expect(screen.getByText('Main deploy altitude')).toBeTruthy();
    expect(document.querySelector('[data-site-editor]')).not.toBeNull();
    expect(screen.getByRole('textbox', { name: /Rail length \(guide travel\)/ })).toBeTruthy();
  });
});
