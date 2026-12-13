import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    // Integration tests start real PostgreSQL and Valkey containers (docs/11 §4).
    testTimeout: 60_000,
    hookTimeout: 180_000,
  },
});
