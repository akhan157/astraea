import type { StepId } from '../neon/workflow';

/** The steps where you are shaping the rocket, so seeing it is part of the job. */
const SHAPING: readonly StepId[] = ['parts', 'weight', 'recovery'];

export const besideByDefault = (step: StepId): boolean => SHAPING.includes(step);

/** What the visual side shows when it is opened from a step. */
export const visualFor = (step: StepId): 'rocket' | 'flight' => (step === 'flight' || step === 'landing' ? 'flight' : 'rocket');
