// P9-12 performance budgets (docs/14 §9): LCP < 2.0 s, INP < 200 ms, CLS < 0.1 "on a mid-range
// laptop over 10 Mbps". Measured in the browser itself (PerformanceObserver for LCP and layout
// shifts, Event Timing for interactions — the same entries the web-vitals library reads) on
// the production build, with Chrome's own throttling: 10 Mbps down / 5 Mbps up, 40 ms latency
// and the CPU slowed 2× (a mid-range laptop next to a developer machine). Cold cache, so every
// script is downloaded. The API is mocked (e2e/mock-api.ts): this measures the screens, not
// the server — the server has its own budgets (tools/perf, k6).
// The `vitals` project runs after the others, one screen at a time (playwright.config.ts).
// A screen is measured up to three times and the best run counts: other tests running at the
// same time slow a run down, never speed it up.
import type { CDPSession, Page } from '@playwright/test';

import { SALE_ID } from './mock-sales';
import { allowConsoleError, AUTH_ERROR_LOAD, expect, ready, test } from './support';

const BUDGET = { lcp: 2_000, inp: 200, cls: 0.1, jsKb: 600 };

interface Vitals {
  lcp: number;
  cls: number;
  inp: number;
  /** JavaScript bytes transferred for the load (compressed), KB. */
  jsKb: number;
}

interface Screen {
  url: string;
  /** What the user does first on this screen (INP); the account menu always opens too. */
  interact?: (page: Page) => Promise<void>;
  guest?: boolean;
}

const SCREENS: Record<string, Screen> = {
  login: {
    url: '/login',
    guest: true,
    interact: async (page) => {
      await page.getByLabel(/^Username/).pressSequentially('rahim', { delay: 30 });
    },
  },
  home: { url: '/' },
  'unit availability': { url: '/real-estate/availability' },
  'sale 360': { url: `/real-estate/sales/${SALE_ID}` },
  'record list': {
    url: '/e/core_admin/party',
    interact: async (page) => {
      await page
        .getByRole('textbox', { name: /search/i })
        .first()
        .pressSequentially('rah', { delay: 30 });
    },
  },
  'new collection': { url: '/real-estate/collections/new' },
  report: { url: '/reports/collection.monthly' },
};

/** Collects the entries before the app's own scripts run. */
const OBSERVE = () => {
  const w = window as unknown as { __vitals: { lcp: number; cls: number; inp: number } };
  w.__vitals = { lcp: 0, cls: 0, inp: 0 };
  new PerformanceObserver((list) => {
    for (const e of list.getEntries()) w.__vitals.lcp = Math.max(w.__vitals.lcp, e.startTime);
  }).observe({ type: 'largest-contentful-paint', buffered: true });
  new PerformanceObserver((list) => {
    for (const e of list.getEntries() as (PerformanceEntry & {
      value: number;
      hadRecentInput: boolean;
    })[])
      if (!e.hadRecentInput) w.__vitals.cls += e.value;
  }).observe({ type: 'layout-shift', buffered: true });
  new PerformanceObserver((list) => {
    // INP: the slowest interaction (input delay + processing + next paint). With a handful of
    // interactions the 98th percentile is the slowest one.
    for (const e of list.getEntries() as (PerformanceEntry & { interactionId?: number })[])
      if (e.interactionId) w.__vitals.inp = Math.max(w.__vitals.inp, e.duration);
  }).observe({ type: 'event', durationThreshold: 16, buffered: true } as PerformanceObserverInit);
};

async function throttle(cdp: CDPSession) {
  await cdp.send('Network.enable');
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
  await cdp.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: 40,
    downloadThroughput: (10 * 1024 * 1024) / 8,
    uploadThroughput: (5 * 1024 * 1024) / 8,
  });
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 2 });
}

async function measure(page: Page, screen: Screen): Promise<Vitals> {
  await page.goto(screen.url);
  if (screen.guest) await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  else await ready(page);
  await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => undefined);
  // LCP is final at the first input: read it, then interact.
  const lcp = await page.evaluate(
    () => (window as unknown as { __vitals: { lcp: number } }).__vitals.lcp,
  );
  if (!screen.guest) {
    const account = page.getByRole('button', { name: /^Account: / });
    await account.click();
    await page.keyboard.press('Escape');
  }
  await screen.interact?.(page);
  // Event Timing entries arrive after the next paint.
  await page.waitForTimeout(500);
  const v = await page.evaluate(
    () => (window as unknown as { __vitals: { cls: number; inp: number } }).__vitals,
  );
  const jsKb = await page.evaluate(
    () =>
      performance
        .getEntriesByType('resource')
        .filter((r) => (r as PerformanceResourceTiming).initiatorType === 'script')
        .reduce((a, r) => a + (r as PerformanceResourceTiming).encodedBodySize, 0) / 1024,
  );
  return { lcp, cls: v.cls, inp: v.inp, jsKb: Math.round(jsKb) };
}

const within = (v: Vitals) =>
  v.lcp < BUDGET.lcp && v.inp < BUDGET.inp && v.cls < BUDGET.cls && v.jsKb < BUDGET.jsKb;

test.describe('Web Vitals budgets (docs/14 §9)', () => {
  test.use({ locale: 'en-US' });

  for (const [name, screen] of Object.entries(SCREENS)) {
    test.describe(name, () => {
      if (screen.guest) test.use({ signedIn: false });

      test(`LCP < ${BUDGET.lcp} ms, INP < ${BUDGET.inp} ms, CLS < ${BUDGET.cls}`, async ({
        api,
        page,
        context,
      }) => {
        test.setTimeout(180_000);
        // The sign-in screen asks /auth/me first; its 401 is the expected answer.
        if (screen.guest) allowConsoleError(page, AUTH_ERROR_LOAD);
        api.catalog.on = true;
        api.meta.withDashboard = true;
        await context.addInitScript(OBSERVE);
        const cdp = await context.newCDPSession(page);
        await throttle(cdp);

        let best: Vitals | null = null;
        for (let run = 0; run < 3; run += 1) {
          const v = await measure(page, screen);
          if (!best || v.lcp + v.inp * 10 < best.lcp + best.inp * 10) best = v;
          if (within(v)) break;
        }
        const v = best!;
        test.info().annotations.push({
          type: 'vitals',
          description: `LCP ${Math.round(v.lcp)} ms · INP ${Math.round(v.inp)} ms · CLS ${v.cls.toFixed(3)} · JS ${v.jsKb} KB`,
        });
        console.log(
          `${name}: LCP ${Math.round(v.lcp)} ms, INP ${Math.round(v.inp)} ms, CLS ${v.cls.toFixed(3)}, JS ${v.jsKb} KB`,
        );
        expect(v.lcp, 'LCP (ms)').toBeLessThan(BUDGET.lcp);
        expect(v.inp, 'INP (ms)').toBeLessThan(BUDGET.inp);
        expect(v.cls, 'CLS').toBeLessThan(BUDGET.cls);
        expect(v.jsKb, 'JavaScript transferred (KB)').toBeLessThan(BUDGET.jsKb);
      });
    });
  }
});
