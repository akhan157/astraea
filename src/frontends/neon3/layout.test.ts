import { describe, expect, it } from 'vitest';
import { WORKFLOW_STEPS } from '../neon/workflow';
import { besideByDefault, visualFor } from './layout';

describe('Neon 3 layout', () => {
  it('puts the rocket beside only the steps that shape it', () => {
    expect(WORKFLOW_STEPS.filter((s) => besideByDefault(s.id)).map((s) => s.id)).toEqual(['parts', 'weight', 'recovery']);
  });
  it('offers the flight, not the rocket, from Flight and Landing', () => {
    expect(WORKFLOW_STEPS.filter((s) => visualFor(s.id) === 'flight').map((s) => s.id)).toEqual(['flight', 'landing']);
  });
});
