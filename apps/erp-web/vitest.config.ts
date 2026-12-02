import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Component tests only; Playwright E2E specs live in e2e/ and run via `test:e2e`.
    include: ['test/**/*.test.{ts,tsx}'],
    environment: 'jsdom',
    setupFiles: ['./test/setup.ts'],
  },
});
