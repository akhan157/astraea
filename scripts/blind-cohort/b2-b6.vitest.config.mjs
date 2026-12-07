import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['scripts/blind-cohort/predict-b2-b6.ts'],
    testTimeout: 300_000,
    maxWorkers: 2,
  },
});
