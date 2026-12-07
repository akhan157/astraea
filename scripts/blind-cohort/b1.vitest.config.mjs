import { defineConfig } from 'vitest/config';
// Blind cohort B1 (docs/internal/collegiate-1.0). Outside the application suite.
export default defineConfig({ test: { environment: 'node', include: ['scripts/blind-cohort/predict-b1.ts'] } });
