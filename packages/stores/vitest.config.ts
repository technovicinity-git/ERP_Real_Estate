import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Browser tests opt into jsdom with `@vitest-environment jsdom`.
    include: ['test/**/*.test.{ts,tsx}'],
  },
});
