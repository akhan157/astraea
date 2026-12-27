import { describe, expect, it } from 'vitest';
import design from '../console/stages/Airframe.tsx?raw';
import aero from '../console/stages/Aero.tsx?raw';
import flight from '../console/stages/Flight.tsx?raw';
import logbook from './logbook/Logbook.tsx?raw';
import { GROUPS, TOOLS, toolFor } from './tools';

describe('front-end tool list', () => {
  it('has a tool for every dock tab in the current workstation', () => {
    for (const [stage, source] of Object.entries({ design, aero, flight })) {
      const dock = source.slice(source.lastIndexOf(`storageKey="${stage}"`));
      const tabs = dock.slice(0, dock.indexOf(']} />'));
      const ids = new Set([...tabs.matchAll(/\bid: '([a-z]+)',(?=\s*(?:label|secondary):)/g)].map((m) => m[1]));
      // `summary` is declared above the dock.
      if (stage === 'flight') ids.add('summary');
      expect(ids.size, stage).toBeGreaterThan(3);
      for (const id of ids) expect(toolFor(stage, id), `${stage}/${id}`).not.toBeNull();
    }
  });

  it('opens something for every stage, and lists every tool in the logbook', () => {
    for (const stage of ['design', 'aero', 'flight', 'verify', 'build']) expect(toolFor(stage)).not.toBeNull();
    const chapters = logbook.match(/const CHAPTERS[\s\S]*?\n\];/)![0];
    for (const t of TOOLS) {
      expect(chapters, t.id).toContain(`'${t.id}'`);
      expect(GROUPS.some((g) => g.id === t.group)).toBe(true);
    }
    expect(new Set(TOOLS.map((t) => t.id)).size).toBe(TOOLS.length);
    expect(toolFor('verify', 'validation')).toBe('evidence');
  });
});
