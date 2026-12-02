// Storybook E2E: every story in Bangla (desktop + phone) and English dark — overflow,
// axe (WCAG 2.2 AA), console errors. Requires a fresh `build-storybook` (turbo test:e2e
// runs it first).
import { defineConfig, devices } from '@playwright/test';

const PORT = 6106;
const CI = Boolean(process.env['CI']);

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: CI,
  retries: CI ? 1 : 0,
  reporter: CI
    ? [['github'], ['html', { open: 'never' }]]
    : [['list'], ['html', { open: 'never' }]],
  use: { baseURL: `http://127.0.0.1:${PORT}`, ...devices['Desktop Chrome'] },
  webServer: {
    command: `node scripts/serve-storybook.mjs ${PORT}`,
    url: `http://127.0.0.1:${PORT}/index.json`,
    reuseExistingServer: !CI,
    timeout: 30_000,
  },
});
