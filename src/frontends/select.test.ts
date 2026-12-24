import { describe, expect, it } from 'vitest';
import { chosenFrontend, offeredFrontends } from './select';

describe('choosing a front end', () => {
  it('opens the current app unless something else was asked for or chosen before', () => {
    expect(chosenFrontend('', null)).toBe('current');
    expect(chosenFrontend('', 'flightline')).toBe('flightline');
    expect(chosenFrontend('?ui=current', 'flightline')).toBe('current');
    expect(chosenFrontend('?ui=nonsense', 'neon2')).toBe('current');
  });
  it('still opens earlier versions, and the old name, by address', () => {
    expect(chosenFrontend('?ui=studio4', null)).toBe('studio4');
    expect(chosenFrontend('?ui=neon5', null)).toBe('flightline');
  });
  it('offers two versions, and never hides the one on screen', () => {
    expect(offeredFrontends('current').map((f) => f.id)).toEqual(['current', 'flightline']);
    expect(offeredFrontends('neon3').map((f) => f.id)).toEqual(['current', 'flightline', 'neon3']);
  });
});
