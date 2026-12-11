import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      exclude: ['src/index.ts'],
      reporter: ['text-summary', 'html'],
      // docs/11-CODING-STANDARDS.md §4: calculators (money, dates) ≥ 95% branches.
      thresholds: { branches: 95, lines: 95, functions: 95, statements: 95 },
    },
  },
});
