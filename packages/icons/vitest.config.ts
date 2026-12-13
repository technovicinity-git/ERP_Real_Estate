import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Component tests opt into jsdom with `@vitest-environment jsdom`; the pipeline and
    // tree-shaking tests run in Node (esbuild needs the real TextEncoder).
    include: ['test/**/*.test.{ts,tsx}'],
    testTimeout: 30_000,
  },
});
