import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    testTimeout: 30_000,
    // Package tests start a real PostgreSQL container.
    hookTimeout: 180_000,
  },
});
