import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    // Integration tests start a real PostgreSQL container (docs/11 §4: testcontainers).
    testTimeout: 60_000,
    hookTimeout: 180_000,
  },
});
