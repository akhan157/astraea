/**
 * The published accuracy claim, tested against the audited record: the
 * arithmetic, the membership of each subset, the exclusions, the link back to
 * the untouched frozen score files, and the copy on every public surface.
 *
 * `pnpm evidence:sync` reruns this file with UPDATE_EVIDENCE_CLAIMS=1, which
 * rewrites only the text between the `evidence:*` markers.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BLIND_RECORD, publishedBlocks, readBlock, signedPct, summarizeBlindRecord, writeBlock } from './blindRecord';

// Vitest runs from the repository root.
const read = (file: string) => new TextDecoder().decode(readFileSync(file));
const exists = (file: string) => { try { readFileSync(file); return true; } catch { return false; } };
const HTML_FILES = new Set(['index.html']);
const UPDATE = process.env.UPDATE_EVIDENCE_CLAIMS === '1';
const short = (id: string) => id.split('-')[0];

describe('audited B15–B27 record', () => {
  const sum = summarizeBlindRecord();

  it('has one entry per vehicle and every flight belongs to exactly one vehicle', () => {
    expect(BLIND_RECORD.vehicles.map((v) => v.id)).toEqual(Array.from({ length: 13 }, (_, i) => `B${15 + i}`));
    const ids = BLIND_RECORD.flights.map((f) => f.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(BLIND_RECORD.vehicles.flatMap((v) => v.flights).sort()).toEqual([...ids].sort());
    for (const f of BLIND_RECORD.flights) {
      expect(BLIND_RECORD.vehicles.find((v) => v.id === f.vehicle)?.flights).toContain(f.id);
      expect(BLIND_RECORD.engines[f.engine]?.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(BLIND_RECORD.cohorts.some((c) => c.id === f.cohort && c.engine === f.engine)).toBe(true);
    }
  });

  it('keeps the archived identities the 1.0.0 table got wrong', () => {
    const name = (id: string) => BLIND_RECORD.vehicles.find((v) => v.id === id)?.name;
    expect(name('B15')).toBe('PSAS Launch 14');
    expect(name('B16')).toBe('ICL APEX I');
    expect(name('B18')).toBe('Space Concordia Arcturus 2.0');
    expect(name('B19')).toBe('ICL ASTRA Mk 1');
    expect(name('B20')).toBe('AIAA Northeastern PTR V3.6');
    expect(name('B22')).toBe('Procyon Vega');
  });

  it('audited errors follow from the predicted and measured apogees', () => {
    for (const f of BLIND_RECORD.flights) {
      const fromMeasured = f.audited.measuredM.map((m) => (f.predictedM / m - 1) * 100).sort((a, b) => a - b);
      const recorded = [...f.audited.errorPct].sort((a, b) => a - b);
      expect(fromMeasured[0], f.id).toBeCloseTo(recorded[0], 0);
      expect(Math.abs(fromMeasured[0] - recorded[0]), f.id).toBeLessThan(0.1);
      expect(Math.abs(fromMeasured[1] - recorded[1]), f.id).toBeLessThan(0.1);
      const [lo, hi] = [Math.min(...f.audited.measuredM), Math.max(...f.audited.measuredM)];
      expect(f.audited.insideInterval90, f.id).toBe(lo >= f.interval90M[0] && hi <= f.interval90M[1]);
    }
  });

  it('preserves the original frozen-scorer results from the untouched score files', () => {
    const scores15 = JSON.parse(read('docs/internal/collegiate-1.0/B15-B22-SCORES.json'));
    const scores23 = JSON.parse(read('docs/internal/collegiate-1.0/B23-B26-SCORES.json'));
    const scores27 = JSON.parse(read('docs/internal/collegiate-1.0/B27-SCORES.json'));
    expect(scores15.predictionsCommitEngine).toBe(BLIND_RECORD.engines['v0.16.1-local'].sha256);
    expect(scores23.publishedEngineSha256).toBe(BLIND_RECORD.engines['v0.16.1-release'].sha256);
    expect(scores27.engineSha256).toBe(BLIND_RECORD.engines['7e2bc1a-test'].sha256);
    const frozen = new Map<string, number | null>([...scores15.cases, ...scores23.cases, scores27.case].map((c: { id: string; apogeeErrorPct?: number | null }) => [c.id, c.apogeeErrorPct ?? null]));
    for (const f of BLIND_RECORD.flights) {
      expect(frozen.has(f.id), f.id).toBe(true);
      const v = frozen.get(f.id) ?? null;
      if (v === null) expect(f.original.errorPct, f.id).toBeNull();
      else expect(Math.abs(v - f.original.errorPct!), f.id).toBeLessThan(0.006);
    }
    expect(BLIND_RECORD.cohorts.map((c) => [c.id, c.originalGate])).toEqual([['B15-B22', 'FAIL'], ['B23-B26', 'FAIL'], ['B27', 'PASS']]);
  });

  it('selects exactly the nine audited vehicles and computes their aggregates', () => {
    expect(sum.selected.ids.map(short)).toEqual(['B15', 'B16', 'B18', 'B19', 'B20', 'B22', 'B23', 'B24', 'B27']);
    expect(sum.selected.within).toBe(9);
    expect(sum.selected.inside90).toBe(9);
    // Hand arithmetic on the archived rounded errors (B20 and B22 are ranges).
    const fixed = 2.0 + 6.39 - 4.61 - 0.05 + 7.6 + 5.88 - 6.51;
    expect(sum.selected.meanErrorPct[0]).toBeCloseTo((fixed + 2.14 + 8.84) / 9, 10);
    expect(sum.selected.meanErrorPct[1]).toBeCloseTo((fixed + 2.51 + 9.42) / 9, 10);
    expect(signedPct(sum.selected.meanErrorPct[0])).toBe('+2.41%');
    expect(signedPct(sum.selected.meanErrorPct[1])).toBe('+2.51%');
    expect(sum.selected.maxAbsErrorPct).toBe(9.42);
    expect(sum.selected.rangedIds).toEqual(['B20', 'B22']);
    expect(sum.selected.sources).toHaveLength(8);
    expect(sum.selected.machRange).toEqual([0.29, 1.79]);
    // The retired +2.45% used B20's upper and B22's lower endpoint at once.
    expect(((fixed + 2.51 + 8.84) / 9).toFixed(2)).toBe('2.45');
  });

  it('computes the Mach ≥ 0.9 subset from the archived Mach numbers', () => {
    expect(sum.transonic.ids.map(short)).toEqual(['B15', 'B16', 'B18', 'B23', 'B24', 'B27']);
    expect(sum.transonic.within).toBe(6);
    expect(sum.transonic.meanErrorPct[0]).toBeCloseTo((2.0 + 6.39 - 4.61 + 7.6 + 5.88 - 6.51) / 6, 10);
    expect(sum.transonic.maxAbsErrorPct).toBe(7.6);
    expect(sum.transonic.machRange).toEqual([0.93, 1.79]);
  });

  it('counts the retained miss and keeps every exclusion out of the aggregates', () => {
    expect(sum.misses.map((f) => f.id)).toEqual(['B25-PSP-DarkMatter3']);
    expect(sum.withMisses).toMatchObject({ n: 10, within: 9 });
    expect(sum.disputed.map((f) => f.vehicle)).toEqual(['B17', 'B21']);
    expect(sum.excluded.map((f) => f.id)).toEqual(['B25-PSP-DarkMatter2']);
    expect(sum.outOfScope.map((f) => f.vehicle)).toEqual(['B26']);
    expect(sum.misses[0].postFix).toMatchObject({ errorPct: 19.0, blind: false });
    const counted = new Set([...sum.selected.ids, ...sum.misses.map((f) => f.id)]);
    for (const f of [...sum.disputed, ...sum.excluded, ...sum.outOfScope]) expect(counted.has(f.id)).toBe(false);
    expect(sum.selected.ids.length + sum.misses.length + sum.disputed.length + sum.excluded.length + sum.outOfScope.length).toBe(BLIND_RECORD.flights.length);
    expect(sum.engines).toHaveLength(3);
  });
});

describe('published evidence blocks', () => {
  const blocks = publishedBlocks();
  for (const [file, named] of Object.entries(blocks)) {
    it(`${file} carries the text generated from the record`, () => {
      const html = HTML_FILES.has(file);
      let source = read(file);
      if (UPDATE) {
        for (const [name, content] of Object.entries(named)) source = writeBlock(source, name, content, html);
        writeFileSync(file, source);
      }
      for (const [name, content] of Object.entries(named)) {
        expect(readBlock(source, name, html), `${file}:${name}`).toBe(html ? content.trim() : content);
      }
    });
  }

  it('no public surface repeats the retired figures or identities', () => {
    const retired = ['±8.8', '+2.45', '2.45 %', '9 of 9 clean', '9 / 9 within', '9/9 clean', 'MASA J350W', 'NUSTARS Subscale', 'VADL NASA SL', 'CalPoly Spaceport', 'OSU Spaceport', 'Purdue-style', 'fixed `v1.0.0` engine', 'fixed v1.0.0 engine'];
    for (const file of ['README.md', 'index.html', 'docs/accuracy.md', 'docs/roadmap.md']) {
      if (!exists(file)) continue;
      // The dated correction note quotes the retired figures on purpose.
      const text = read(file).replace(/> \*\*Correction \(1\.0\.1\)\.\*\*[\s\S]*?\n\n/, '');
      for (const phrase of retired) expect(text.includes(phrase), `${file} contains "${phrase}"`).toBe(false);
    }
  });
});
