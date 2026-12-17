/**
 * Wave 5 — Final UI Provenance Tier & Mandatory Hardware-Test Warning Audit.
 *
 * Pins every ProvenancePill call site across the 5 workstation stages and both
 * mandatory hardware-test disclosures (4F BP ground-test warning in RecoveryCard
 * and SRAD static-test warning in BatesPanel) so provenance labels and safety
 * disclosures cannot silently drift or be upgraded without measured evidence.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

function readSrc(relPath: string): string {
  return new TextDecoder().decode(readFileSync(fileURLToPath(new URL(relPath, import.meta.url))));
}

describe('Wave 5 — UI ProvenancePill & mandatory hardware-test warning invariants', () => {
  it('keeps unbenchmarked stages/cards pinned to engineering-model or labs', () => {
    // Recovery stage & separation charge (Wave 2: drogue +6.08 m/s fast, collegiate main -1.51 m/s slow)
    expect(readSrc('../stages/Recovery.tsx')).toContain('<ProvenancePill tier="engineering-model" />');
    expect(readSrc('../evidence/RecoveryCard.tsx')).toContain('<ProvenancePill tier="engineering-model" />');

    // Monte Carlo landing dispersion (Wave 2: 0/8 recommended R90 containment across 8 GPS tracks + RAOB)
    expect(readSrc('../stages/Flight.tsx')).toContain(
      '<PanelHeader title="Landing dispersion" sub="per-run-v2, seeded" right={<ProvenancePill tier="engineering-model" />} />',
    );

    // Drag calibration (Wave 1: experimental transfer degraded 4/6 airframes; UI fits legacy only)
    expect(readSrc('../evidence/CalibrationCard.tsx')).toContain('<ProvenancePill tier="engineering-model" />');

    // Stability breakdown & Fin flutter in Aero stay engineering-model
    const aero = readSrc('../stages/Aero.tsx');
    expect((aero.match(/<ProvenancePill tier="engineering-model" \/>/g) ?? []).length).toBeGreaterThanOrEqual(2);
    expect(aero).toContain("tier={sweep?.fallbackToLegacy || vehicle.flightDragSource === 'legacy' ? 'engineering-model' : 'benchmarked'}");

    // Verify ruleset verdict stays engineering-model
    expect(readSrc('../stages/Verify.tsx')).toContain('<ProvenancePill tier="engineering-model" />');

    // BATES coupled ballistics & Propellant Studio stay gated in Labs
    expect(readSrc('../stages/motor/BatesPanel.tsx')).toContain('tier="labs"');
    expect(readSrc('../stages/Motor.tsx')).toContain('Labs · SRAD');
  });

  it('preserves Flight dynamic benchmarked gating via expectedErrorLine', () => {
    const flight = readSrc('../stages/Flight.tsx');
    expect(flight).toContain("const flightTier = expectedErrorLine(run).startsWith('Average') ? 'benchmarked' : 'engineering-model';");
    expect(flight).toContain('<ProvenancePill tier={flightTier} />');
  });

  it('preserves mandatory hardware-test disclosures on 4F BP charge sizing and SRAD BATES motors', () => {
    const recoveryCard = readSrc('../evidence/RecoveryCard.tsx');
    expect(recoveryCard).toContain('Ground-test every ejection charge before flight');

    const batesPanel = readSrc('../stages/motor/BatesPanel.tsx');
    expect(batesPanel).toContain('static-test all SRAD hardware');
  });
});
