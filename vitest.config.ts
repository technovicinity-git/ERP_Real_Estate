// Root-only Vitest project: workspace contract tests (test/). Each workspace package
// runs its own `vitest run` via Turborepo.
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    exclude: ['test/fixtures/**', '**/node_modules/**'],
    testTimeout: 30_000,
  },
});
