// Shared E2E helpers (docs/14 §13 checklist): every test fails on unexpected browser console
// errors; axe (WCAG 2.2 AA); EN/BN screenshots per viewport for the PR.
import path from 'node:path';

import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test as base } from '@playwright/test';

import { MockApi } from './mock-api';

const allowedErrors = new WeakMap<Page, RegExp[]>();

export const test = base.extend<{ consoleGuard: void; signedIn: boolean; api: MockApi }>({
  /** Start each test signed in (session cookie + mocked /auth/me). Auth specs turn it off. */
  signedIn: [true, { option: true }],
  api: [
    async ({ context, baseURL, signedIn }, use) => {
      const api = new MockApi();
      await api.install(context);
      if (signedIn) {
        const url = baseURL ?? 'http://127.0.0.1:3100';
        await context.addCookies([
          { name: 'nexus_session', value: 'e2e-session', url },
          { name: 'nexus_csrf', value: 'e2e-csrf', url },
        ]);
      }
      await use(api);
    },
    { auto: true },
  ],
  consoleGuard: [
    async ({ page }, use) => {
      const errors: string[] = [];
      allowedErrors.set(page, []);
      page.on('console', (msg) => {
        if (msg.type() === 'error') errors.push(msg.text());
      });
      page.on('pageerror', (err) => errors.push(err.message));
      await use();
      const allowed = allowedErrors.get(page) ?? [];
      const unexpected = errors.filter((text) => !allowed.some((pattern) => pattern.test(text)));
      expect(unexpected, 'browser console errors').toEqual([]);
    },
    { auto: true },
  ],
});

export { expect };

/** Lets one test accept a specific, expected browser error (nothing else). */
export function allowConsoleError(page: Page, pattern: RegExp) {
  allowedErrors.get(page)?.push(pattern);
}

/** Chromium logs every deliberate API error answer (wrong password, expired session…). */
export const AUTH_ERROR_LOAD = /^Failed to load resource: .*status of (400|401|403|429) [(]/;

/** Chromium reports a deliberate 404 load itself. */
export const NOT_FOUND_LOAD = /^Failed to load resource: .*status of 404/;

export const heading = (page: Page) => page.getByRole('heading', { level: 1 });

export async function expectNoA11yViolations(page: Page) {
  // Check the resting state: a pointer left over the last clicked button shows its hover colour.
  await page.mouse.move(0, 0);
  // Let open/close animations (dialog fade/zoom) finish: half-faded text fails colour contrast.
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        // Endless ones (skeleton pulse, spinners) never finish.
        .filter((a) => a.effect?.getTiming().iterations !== Infinity)
        .map((a) => a.finished.catch(() => undefined)),
    ),
  );
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(
    results.violations.map(
      (v) =>
        `${v.id}: ${v.help} @ ${v.nodes
          .map((n) => {
            // Colour contrast: say which colours and what ratio, not just where.
            const d = n.any[0]?.data as
              { fgColor?: string; bgColor?: string; contrastRatio?: number } | undefined;
            const colours = d?.fgColor
              ? ` (${d.fgColor} on ${d.bgColor ?? '?'} = ${d.contrastRatio ?? '?'}:1)`
              : '';
            return n.target.join(' ') + colours;
          })
          .join(', ')}`,
    ),
  ).toEqual([]);
}

/** EN/BN screenshots for the PR (docs/14 §13): test-results/screenshots/<viewport>-<name>.png */
export async function screenshot(page: Page, name: string) {
  const { project } = test.info();
  await page.screenshot({
    path: path.join(project.outputDir, 'screenshots', `${project.name}-${name}.png`),
    fullPage: true,
  });
}

/** True where the sidebar is a rail (≥ 1024px); below that it is a drawer. */
export const hasRail = (page: Page) => (page.viewportSize()?.width ?? 0) >= 1024;

/**
 * Waits until the app is interactive: the company switcher renders only after the client
 * has hydrated and restored the tab's company, so key handlers are attached by then.
 */
export async function ready(page: Page) {
  await expect(page.getByRole('combobox', { name: /^(Company|কোম্পানি) / })).toBeVisible();
}

/**
 * How far the page scrolls sideways (≤ 0 = it doesn't). Checks the document and the shell's
 * <main>, which is the scroll container inside the app shell.
 */
export function pageOverflowX(page: Page): Promise<number> {
  return page.evaluate(() => {
    const doc = document.documentElement;
    const main = document.querySelector('main');
    return Math.max(
      doc.scrollWidth - doc.clientWidth,
      main ? main.scrollWidth - main.clientWidth : 0,
    );
  });
}
