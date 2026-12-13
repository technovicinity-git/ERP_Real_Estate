import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    testTimeout: 30_000,
    // health.test.ts starts a real PostgreSQL container for the readiness check.
    hookTimeout: 180_000,
  },
});
