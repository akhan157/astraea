/**
 * Wave 5 — Final UI Provenance Tier & Mandatory Hardware-Test Warning Audit.
 *
 * Scans every non-test `.tsx` file under `src/console/` (with comments stripped)
 * and asserts the EXACT count (14) and exact file-by-file inventory of every
 * `<ProvenancePill ... />` call site, preventing any unreviewed `tier="benchmarked"`
 * addition or silent removal/commenting-out of mandatory hardware-test disclosures.
 */
import * as fsRaw from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const fs = fsRaw as unknown as {
  readdirSync(path: string): string[];
  readFileSync(path: string): Uint8Array;
  statSync(path: string): { isDirectory(): boolean };
};

const CONSOLE_ROOT = fileURLToPath(new URL('..', import.meta.url));

function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');
}

function walkTsx(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir)) {
    const full = join(dir, entry);
    if (fs.statSync(full).isDirectory()) {
      walkTsx(full, out);
    } else if (entry.endsWith('.tsx') && !entry.endsWith('.test.tsx') && entry !== 'ProvenancePill.tsx') {
      out.push(full);
    }
  }
  return out;
}

function toConsoleRel(fullPath: string): string {
  const normRoot = CONSOLE_ROOT.replace(/\\/g, '/').replace(/\/+$/, '') + '/';
  const normFull = fullPath.replace(/\\/g, '/');
  return normFull.startsWith(normRoot) ? normFull.slice(normRoot.length) : normFull;
}

describe('Wave 5 — Exhaustive UI ProvenancePill & mandatory hardware-test warning audit', () => {
  it('pins the exact set and count (14) of production ProvenancePill call sites across src/console/', () => {
    const found: Record<string, string[]> = {};
    for (const file of walkTsx(CONSOLE_ROOT)) {
      const cleaned = stripComments(new TextDecoder().decode(fs.readFileSync(file)));
      const matches = [...cleaned.matchAll(/<ProvenancePill\b([\s\S]*?)\/>/g)].map((m) =>
        m[1].replace(/\s+/g, ' ').trim(),
      );
      if (matches.length > 0) {
        found[toConsoleRel(file)] = matches;
      }
    }

    const totalPills = Object.values(found).reduce((sum, arr) => sum + arr.length, 0);
    expect(totalPills).toBe(14);

    // Exact inventory of all 14 production call sites — any newly added or upgraded pill fails this test
    expect(Object.keys(found).sort()).toEqual([
      'evidence/CalibrationCard.tsx',
      'evidence/RecoveryCard.tsx',
      'stages/Aero.tsx',
      'stages/Flight.tsx',
      'stages/Recovery.tsx',
      'stages/RecoveryMapPanel.tsx',
      'stages/StructuralPanel.tsx',
      'stages/ThermalPanel.tsx',
      'stages/Verify.tsx',
      'stages/motor/BatesPanel.tsx',
    ]);

    expect(found['evidence/CalibrationCard.tsx']).toEqual(['tier="engineering-model"']);
    expect(found['evidence/RecoveryCard.tsx']).toEqual(['tier="engineering-model"']);
    expect(found['stages/Recovery.tsx']).toEqual(['tier="engineering-model"']);
    expect(found['stages/RecoveryMapPanel.tsx']).toEqual([
      'tier="engineering-model"',
      'tier="engineering-model"',
    ]);
    expect(found['stages/StructuralPanel.tsx']).toEqual(['tier="engineering-model"']);
    expect(found['stages/ThermalPanel.tsx']).toEqual(['tier="engineering-model"']);
    expect(found['stages/Verify.tsx']).toEqual(['tier="engineering-model"']);
    expect(found['stages/Aero.tsx']).toEqual([
      "tier={sweep?.fallbackToLegacy || vehicle.flightDragSource === 'legacy' ? 'engineering-model' : 'benchmarked'}",
      'tier="engineering-model"',
      'tier="engineering-model"',
    ]);
    expect(found['stages/Flight.tsx']).toEqual([
      'tier={flightTier}',
      'tier="engineering-model"',
    ]);
    expect(found['stages/motor/BatesPanel.tsx']).toHaveLength(1);
    expect(found['stages/motor/BatesPanel.tsx'][0]).toContain('tier="labs"');
  });

  it('preserves dynamic benchmarked gating in Flight.tsx and Labs gating in Motor.tsx', () => {
    const flight = stripComments(new TextDecoder().decode(fs.readFileSync(join(CONSOLE_ROOT, 'stages/Flight.tsx'))));
    expect(flight).toContain(
      "const flightTier = expectedErrorLine(run).startsWith('Average') ? 'benchmarked' : 'engineering-model';",
    );

    const motor = stripComments(new TextDecoder().decode(fs.readFileSync(join(CONSOLE_ROOT, 'stages/Motor.tsx'))));
    expect(motor).toContain('Labs · SRAD');
  });

  it('preserves active (uncommented) mandatory hardware-test warnings on 4F BP charge sizing and SRAD BATES', () => {
    const recoveryCard = stripComments(
      new TextDecoder().decode(fs.readFileSync(join(CONSOLE_ROOT, 'evidence/RecoveryCard.tsx'))),
    );
    expect(recoveryCard).toContain('Ground-test every ejection charge before flight');

    const batesPanel = stripComments(
      new TextDecoder().decode(fs.readFileSync(join(CONSOLE_ROOT, 'stages/motor/BatesPanel.tsx'))),
    );
    expect(batesPanel).toContain('static-test all SRAD hardware');
  });
});
