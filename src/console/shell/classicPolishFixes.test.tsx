// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Tooltip } from 'radix-ui';
import { InfoPopover } from '../kit/InfoPopover';
import { Segmented } from '../kit/Fields';
import { Palette, type PalettePlace } from './Shell';
import { RulesetSummaryPill } from '../stages/RulesetPanel';
import { PartsTree } from './PartsTree';
import { RULESETS, evaluateRuleset } from '../../application/rulesets';
import { qualifyRuleChecks } from '../../application/verificationVerdict';
import { consoleJobStub, resetConsoleState, stubEngine } from '../testFixtures';

let teardown: (() => void) | null = null;

beforeEach(() => {
  if (typeof globalThis.ResizeObserver === 'undefined') {
    globalThis.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
  }
  if (!Element.prototype.scrollIntoView) {
    Element.prototype.scrollIntoView = vi.fn();
  }
  teardown = stubEngine().teardown;
  resetConsoleState();
  consoleJobStub();
});

afterEach(() => {
  cleanup();
  teardown?.();
  teardown = null;
});

describe('Classic accessibility & palette routing fixes', () => {
  it('InfoPopover avoids duplicating "About about ..." when title already starts with About', () => {
    render(
      <>
        <InfoPopover title="About Design"><p>Help text</p></InfoPopover>
        <InfoPopover title="CD₀ Subsonic"><p>Drag info</p></InfoPopover>
      </>,
    );
    const triggers = screen.getAllByRole('button');
    expect(triggers[0].getAttribute('aria-label')).toBe('About Design');
    expect(triggers[1].getAttribute('aria-label')).toBe('About cd₀ subsonic');
  });

  it('RulesetSummaryPill does not repeat the ruleset short name inside aria-label', () => {
    const raw = evaluateRuleset(RULESETS.generic, {
      railExitMps: 20,
      marginAtRailExitCal: 3.1,
      driftM: 80,
      descentTimeS: 60,
      maxSectionEnergyJ: 50,
      apogeeM: 550,
    });
    const qualified = qualifyRuleChecks(raw, { hasRun: true, validity: 'PASS', rulesetId: 'generic' });
    render(<RulesetSummaryPill ruleset={RULESETS.generic} checks={qualified} />);
    const pill = document.querySelector('[data-ruleset-summary]')!;
    const label = pill.getAttribute('aria-label') ?? '';
    expect(label).toMatch(/^Ruleset only · Generic safety screens: \d+ pass/);
    expect(label).not.toContain('Generic safety screens: Generic:');
  });

  it('Segmented gives icon-only radio buttons an explicit aria-label from title', () => {
    render(
      <Segmented
        ariaLabel="Canvas view"
        value="3d"
        onChange={() => undefined}
        options={[
          { value: '3d', label: <svg aria-hidden="true" />, title: '3D' },
          { value: 'split', label: <svg aria-hidden="true" />, title: '3D + 2D' },
          { value: '2d', label: '2D', title: '2D drawing' },
        ]}
      />,
    );
    expect(screen.getByRole('radio', { name: '3D' }).getAttribute('aria-label')).toBe('3D');
    expect(screen.getByRole('radio', { name: '3D + 2D' }).getAttribute('aria-label')).toBe('3D + 2D');
    expect(screen.getByRole('radio', { name: '2D' }).getAttribute('aria-label')).toBeNull();
  });

  it('PartsTree template button has explicit aria-label="Start from a template"', () => {
    render(<Tooltip.Provider><PartsTree /></Tooltip.Provider>);
    const btn = screen.getByRole('button', { name: 'Start from a template' });
    expect(btn.getAttribute('aria-label')).toBe('Start from a template');
  });

  it('Palette matches places by id and keywords (e.g. "Thermal" -> Heating) and dispatches dock tabs for Validation & 3D playback', () => {
    const onPlace = vi.fn();
    const places: PalettePlace[] = [
      { id: 'thermal', label: 'Heating', about: 'Peak temperature at supersonic speed', keywords: 'aerothermal stagnation' },
    ];
    const events: Array<{ storageKey?: string; tabId?: string }> = [];
    const listener = (e: Event) => events.push((e as CustomEvent).detail);
    window.addEventListener('ws:dock-tab', listener);

    try {
      render(
        <Tooltip.Provider>
          <Palette open setOpen={() => undefined} openShortcuts={() => undefined} places={places} onPlace={onPlace} />
        </Tooltip.Provider>,
      );
      const input = screen.getByPlaceholderText(/Search, or type/i);
      fireEvent.change(input, { target: { value: 'Thermal' } });
      fireEvent.click(screen.getByText('Heating'));
      expect(onPlace).toHaveBeenCalledWith('thermal');

      fireEvent.change(input, { target: { value: 'Flight log overlay' } });
      fireEvent.click(screen.getByText(/Flight log overlay & Validation/i));
      expect(events).toContainEqual({ storageKey: 'verify', tabId: 'validation' });

      fireEvent.change(input, { target: { value: 'Open 3D flight playback' } });
      fireEvent.click(screen.getByText(/Open 3D flight playback/i));
      expect(events).toContainEqual({ storageKey: 'flight', tabId: '3d-playback' });
    } finally {
      window.removeEventListener('ws:dock-tab', listener);
    }
  });
});
