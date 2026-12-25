import { describe, expect, it } from 'vitest';
import { ACCURACY_CLAIM } from './evidenceClaims';
import { accuracyClaim } from '../evidence/blindRecord';

/**
 * The claim is generated from the audited record; its arithmetic, membership
 * and exclusions are tested in src/evidence/publishedClaims.test.ts. These
 * checks keep the workstation copy tied to the generator and keep retired
 * figures from coming back.
 */
describe('ACCURACY_CLAIM', () => {
  it('is the claim generated from the audited record', () => {
    expect(ACCURACY_CLAIM).toBe(accuracyClaim());
  });

  it('states the corrected figures and their limits', () => {
    expect(ACCURACY_CLAIM).toContain('within ±10% on audited readings');
    expect(ACCURACY_CLAIM).toContain('mean error +2.41% to +2.51%');
    expect(ACCURACY_CLAIM).toContain('9 of 10 were within ±10%');
    expect(ACCURACY_CLAIM).toContain('B28');
    expect(ACCURACY_CLAIM).toContain('B32–B38');
    expect(ACCURACY_CLAIM).toContain('Not a prospective pass rate.');
    expect(ACCURACY_CLAIM).toMatch(/none the 1\.0\.0 release binary/);
    expect(ACCURACY_CLAIM).toMatch(/Engineering design tool — not flight approval\.$/);
  });

  it('never repeats the retired figures', () => {
    for (const retired of ['±8.8%', '+2.45%', '9 of 9 clean', '100% inside', 'Independent SHA-256']) {
      expect(ACCURACY_CLAIM).not.toContain(retired);
    }
  });
});
