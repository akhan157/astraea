import { describe, expect, it } from 'vitest';
import { ACCURACY_CLAIM } from './evidenceClaims';

/**
 * The claim is customer-facing evidence wording: any edit is a deliberate,
 * reviewed change to what the product asserts. Pinning the whole string keeps
 * the model status panel and published copies from drifting.
 */
describe('ACCURACY_CLAIM', () => {
  it('pins the exact customer-facing 1.0 accuracy claim', () => {
    expect(ACCURACY_CLAIM).toBe(
      'Astraea 1.0 default model: apogee error averaged 5.6% across 20 published rockets (18 of 20 within 10%) with site temperature set and the nozzle exit set where the design has one, 5.9% (16 of 20) with them blank (development data). Independent SHA-256 pre-sealed blind cohorts (B15–B27, Mach 0.29–1.79): 9 of 9 clean composite-motor collegiate/HPR vehicles within ±8.8% (+2.45% mean bias, 100% inside the 90% interval), including 6 of 6 transonic/supersonic flights (Mach 0.93–1.79) within ±7.6%; earlier archive-gap cohorts (B1–B14) and anomalous or out-of-envelope cases (B17 early ejection, B21 unmatched motor, B25 steep boattail +19.0% after 1.0 fix, B26 low-power C11 −17.3%) are published in full. Shapes it cannot model use legacy drag, which has no blind test on those shapes. Engineering design tool — not flight approval.',
    );
  });
});
