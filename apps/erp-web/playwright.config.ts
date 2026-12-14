// E2E against the production build (`next build` runs first via turbo `test:e2e`).
// Viewports per docs/14 §3.2/§13: laptop 1366×768, tablet, phone.
import { defineConfig, devices } from '@playwright/test';

const PORT = 3100;
const CI = Boolean(process.env['CI']);

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  // `pnpm test:e2e` runs this suite and the other one at the same time (turbo). At the
  // default 50% of cores each, 16 browsers + 2 servers saturate a 16-thread machine and
  // slow-but-correct steps miss their assertion window. 25% each leaves headroom.
  ...(CI ? {} : { workers: '25%' }),
  // Production build on a busy machine: give each assertion 10 s (a stuck state still fails).
  expect: { timeout: 10_000 },
  forbidOnly: CI,
  retries: CI ? 1 : 0,
  reporter: CI
    ? [['github'], ['html', { open: 'never' }]]
    : [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    colorScheme: 'light',
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'desktop',
      testIgnore: /vitals\.spec\.ts/,
      use: { ...devices['Desktop Chrome'], viewport: { width: 1366, height: 768 } },
    },
    {
      name: 'tablet',
      testIgnore: /vitals\.spec\.ts/,
      use: { ...devices['Desktop Chrome'], viewport: { width: 768, height: 1024 }, hasTouch: true },
    },
    { name: 'phone', testIgnore: /vitals\.spec\.ts/, use: { ...devices['Pixel 7'] } },
    // Web Vitals budgets (docs/14 §9) on the laptop profile, after the other projects and one
    // screen at a time: measured on a quiet machine, not next to a thousand other tests.
    {
      name: 'vitals',
      testMatch: /vitals\.spec\.ts/,
      dependencies: ['desktop', 'tablet', 'phone'],
      fullyParallel: false,
      use: { ...devices['Desktop Chrome'], viewport: { width: 1366, height: 768 } },
    },
  ],
  webServer: {
    command: `pnpm exec next start -p ${PORT}`,
    url: `http://127.0.0.1:${PORT}`,
    reuseExistingServer: !CI,
    timeout: 120_000,
  },
});
