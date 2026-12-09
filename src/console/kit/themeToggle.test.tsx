// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Tooltip } from 'radix-ui';
import { DARK_PALETTE, LIGHT_PALETTE } from './theme';
import { contrastRatio } from '../viewport/appearance';
import { StatusBar } from '../shell/Shell';
import { useSessionStore } from '../../state/session';
import { useProjectStore } from '../../state/project';
import { stubEngine } from '../testFixtures';

let teardown: () => void;

beforeEach(() => {
  localStorage.clear();
  teardown = stubEngine().teardown;
  useProjectStore.getState().loadPreset('nasaStudent');
  useSessionStore.getState().setTheme('dark');
});

afterEach(() => {
  cleanup();
  teardown();
  useSessionStore.getState().setTheme('dark');
  localStorage.clear();
});

describe('WCAG AA palette contrast', () => {
  it('lifts dark-mode dim text above 5.2:1 on panel and raised surfaces', () => {
    expect(contrastRatio(DARK_PALETTE.dim, DARK_PALETTE.panel)).toBeGreaterThanOrEqual(5.2);
    expect(contrastRatio(DARK_PALETTE.dim, DARK_PALETTE.raised)).toBeGreaterThanOrEqual(5.2);
    expect(contrastRatio(DARK_PALETTE.muted, DARK_PALETTE.panel)).toBeGreaterThanOrEqual(7.0);
    expect(contrastRatio(DARK_PALETTE.fg, DARK_PALETTE.panel)).toBeGreaterThanOrEqual(14.0);
  });

  it('meets WCAG AA contrast across the Light / Launch-Field palette', () => {
    expect(contrastRatio(LIGHT_PALETTE.fg, LIGHT_PALETTE.panel)).toBeGreaterThanOrEqual(12.0);
    expect(contrastRatio(LIGHT_PALETTE.muted, LIGHT_PALETTE.panel)).toBeGreaterThanOrEqual(7.0);
    expect(contrastRatio(LIGHT_PALETTE.dim, LIGHT_PALETTE.panel)).toBeGreaterThanOrEqual(5.5);
    expect(contrastRatio(LIGHT_PALETTE.dim, LIGHT_PALETTE.sunken)).toBeGreaterThanOrEqual(5.0);
    expect(contrastRatio(LIGHT_PALETTE.accentFg, LIGHT_PALETTE.accent)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(LIGHT_PALETTE.ok, LIGHT_PALETTE.panel)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(LIGHT_PALETTE.warn, LIGHT_PALETTE.panel)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(LIGHT_PALETTE.bad, LIGHT_PALETTE.panel)).toBeGreaterThanOrEqual(4.5);
  });
});

describe('StatusBar dark/light theme toggle', () => {
  it('toggles theme, persists to localStorage, and syncs documentElement.dataset.theme', () => {
    render(<Tooltip.Provider><StatusBar /></Tooltip.Provider>);
    expect(useSessionStore.getState().theme).toBe('dark');
    expect(document.documentElement.dataset.theme).toBe('dark');

    const toggle = screen.getByRole('button', { name: /Switch to light launch-field theme/i });
    expect(toggle.getAttribute('aria-pressed')).toBe('false');

    fireEvent.click(toggle);
    expect(useSessionStore.getState().theme).toBe('light');
    expect(localStorage.getItem('astraea.theme.v1')).toBe('light');
    expect(document.documentElement.dataset.theme).toBe('light');

    const toDark = screen.getByRole('button', { name: /Switch to dark theme/i });
    expect(toDark.getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(toDark);
    expect(useSessionStore.getState().theme).toBe('dark');
    expect(localStorage.getItem('astraea.theme.v1')).toBe('dark');
    expect(document.documentElement.dataset.theme).toBe('dark');
  });
});
