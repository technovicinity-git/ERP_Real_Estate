// Root-only Vitest project: workspace contract tests (test/). Each workspace package
// runs its own `vitest run` via Turborepo.
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    exclude: ['test/fixtures/**', '**/node_modules/**'],
    // ESLint config resolution loads the whole workspace's lint setup; under a full parallel
    // `pnpm test` that alone can take tens of seconds.
    testTimeout: 90_000,
  },
});
