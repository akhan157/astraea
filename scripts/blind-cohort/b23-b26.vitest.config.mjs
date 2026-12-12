import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['scripts/blind-cohort/predict-b23-b26.ts'],
    environment: 'node',
    testTimeout: 300_000,
  },
});
