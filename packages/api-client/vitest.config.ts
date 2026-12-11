import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Hook tests opt into jsdom with `@vitest-environment jsdom`.
    include: ['test/**/*.test.{ts,tsx}'],
  },
});
