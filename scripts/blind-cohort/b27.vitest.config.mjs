import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['scripts/blind-cohort/predict-b27.ts'],
    environment: 'node',
    testTimeout: 120_000,
  },
});
