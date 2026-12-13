import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // React tests opt into jsdom with a `@vitest-environment jsdom` comment.
    include: ['test/**/*.test.{ts,tsx}'],
  },
});
