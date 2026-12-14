// Task time (P9-13 AC "receive payment < 30 s", docs/14 §14). The browser does the task the way a
// trained cashier would, and every step also adds its human time from the Keystroke-Level Model
// (Card, Moran & Newell): K 0.28 s a keystroke (average typist), P 1.1 s to point with the mouse,
// B 0.1 s a button press or release, H 0.4 s to move a hand between keyboard and mouse, M 1.35 s
// to think before a step. What the system takes (page loads, search, save) is measured, not
// estimated. Estimate = human operators + measured system time; it must stay under the budget
// with room to spare. Real people are timed in the usability sessions (docs/guides/
// usability-testing.md); this check keeps a change from quietly adding steps to the task.
import type { Page } from '@playwright/test';

import { ALL_MENU_PERMISSIONS, meFixture } from '../test/fixtures/me';
import { SALE_BOOKING_ID } from './mock-sales';
import { expect, ready, test } from './support';

test.use({ locale: 'en-US' });

const KLM = { K: 0.28, P: 1.1, B: 0.1, H: 0.4, M: 1.35 } as const;
const BUDGET_S = 30;

class TaskClock {
  human = 0;
  system = 0;
  readonly steps: string[] = [];
  constructor(private readonly page: Page) {}

  private add(label: string, seconds: number) {
    this.human += seconds;
    this.steps.push(`${label}: ${seconds.toFixed(2)} s`);
  }
  /** Decide what to do next (look for the field, check the amount). */
  think(label: string) {
    this.add(`M ${label}`, KLM.M);
  }
  async type(text: string) {
    await this.page.keyboard.type(text);
    this.add(`K×${text.length} "${text}"`, KLM.K * text.length);
  }
  /** One key or chord (a chord counts each key). */
  async press(key: string) {
    await this.page.keyboard.press(key);
    this.add(`K ${key}`, KLM.K * key.split('+').length);
  }
  async click(locator: ReturnType<Page['getByRole']>, label: string) {
    await locator.click();
    this.add(`P+BB ${label}`, KLM.P + 2 * KLM.B);
  }
  hand(label: string) {
    this.add(`H ${label}`, KLM.H);
  }
  /** Waits for the system and counts the time it took. */
  async wait(what: () => Promise<unknown>) {
    const started = performance.now();
    await what();
    this.system += (performance.now() - started) / 1000;
  }
  get total() {
    return this.human + this.system;
  }
  report() {
    return `${this.steps.join('\n')}\nhuman ${this.human.toFixed(1)} s + system ${this.system.toFixed(1)} s = ${this.total.toFixed(1)} s`;
  }
}

test.describe('task time', () => {
  test.beforeEach(({ api }, info) => {
    test.skip(info.project.name !== 'desktop', 'Timed on the cashier’s desktop');
    api.me = meFixture({
      permissions: [
        ...ALL_MENU_PERMISSIONS,
        'menu.re.collections',
        're.sale.read',
        're.collection.read',
        're.collection.create',
        're.booking.read',
      ],
    });
  });

  test('receive payment, keyboard: find the sale, take what is due, Save & print', async ({
    page,
  }) => {
    const clock = new TaskClock(page);
    await clock.wait(async () => {
      await page.goto('/real-estate/collections/new');
      await ready(page);
    });
    const search = page.getByRole('combobox', { name: /Search unit code/ });
    await expect(search).toBeFocused();
    clock.think('the customer says unit A-5');
    await clock.type('A-5');
    await clock.wait(() =>
      expect(page.getByRole('option', { name: /A-5 · Rahim Uddin/ })).toBeVisible(),
    );
    clock.think('the right customer?');
    await clock.press('Enter');
    const amount = page.getByLabel('Amount (৳)');
    await clock.wait(() => expect(amount).toHaveValue('3,99,400'));
    clock.think('the amount matches the cash in hand');
    const popup = page.waitForEvent('popup');
    await clock.press('Control+Enter');
    await clock.wait(async () => {
      const tab = await popup;
      await expect(tab.getByRole('heading', { name: /Money receipt MR-/ })).toBeVisible();
      await tab.close();
    });
    test.info().annotations.push({ type: 'task time', description: clock.report() });
    expect(clock.total, clock.report()).toBeLessThan(BUDGET_S);
  });

  test('receive payment, mouse and a part payment typed in', async ({ page }) => {
    const clock = new TaskClock(page);
    await clock.wait(async () => {
      await page.goto(`/real-estate/collections/new?booking=${SALE_BOOKING_ID}`);
      await ready(page);
    });
    const amount = page.getByLabel('Amount (৳)');
    await clock.wait(() => expect(amount).toBeFocused());
    clock.think('the customer pays part of what is due');
    await clock.press('Control+a');
    await clock.type('50000');
    await clock.wait(() =>
      expect(page.getByRole('region', { name: 'Allocation (preview)' })).toContainText(
        'Installment 7 of 36',
      ),
    );
    clock.think('check where the money goes');
    clock.hand('to the mouse');
    await clock.click(page.getByRole('button', { name: 'Save', exact: true }), 'Save');
    await clock.wait(() =>
      expect(page.getByRole('heading', { name: /Money receipt MR-.* saved/ })).toBeVisible(),
    );
    test.info().annotations.push({ type: 'task time', description: clock.report() });
    expect(clock.total, clock.report()).toBeLessThan(BUDGET_S);
  });
});
