// AC (P0-08): "BN text renders without overflow" — for EVERY story in the built Storybook.
// Each story renders in Bangla at laptop and phone width, and in English dark mode, and must
// have: no clipped text, no horizontal page scroll, no axe WCAG 2.2 AA violations and no
// console errors. Screenshots land in test-results/storybook/ for review.
import { readFileSync } from 'node:fs';
import path from 'node:path';

import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';

type IndexEntry = { id: string; type: string; title: string; name: string };
const index = JSON.parse(
  readFileSync(path.join(import.meta.dirname, '..', 'storybook-static', 'index.json'), 'utf8'),
) as { entries: Record<string, IndexEntry> };
const stories = Object.values(index.entries).filter((e) => e.type === 'story');

/**
 * axe rules disabled for one specific story, each with the reason. Keep this list tiny.
 * - select--open: while the listbox is open, Radix hides the page behind it (aria-hidden)
 *   and traps focus inside the listbox, so the hidden trigger cannot actually receive focus;
 *   axe still reports the focusable trigger under aria-hidden.
 */
const AXE_EXCEPTIONS: Record<string, string[]> = {
  'primitives-select--open': ['aria-hidden-focus'],
};

const COMBOS = [
  { name: 'bn-laptop', globals: 'locale:bn;theme:light', viewport: { width: 1366, height: 768 } },
  { name: 'bn-phone', globals: 'locale:bn;theme:light', viewport: { width: 375, height: 812 } },
  { name: 'en-dark', globals: 'locale:en;theme:dark', viewport: { width: 1366, height: 768 } },
] as const;

/** Elements whose content is cut off (overflow hidden/clip) — except intentional truncation
 *  that keeps the full text in a `title` tooltip, and visually-hidden (sr-only) text. */
async function clippedElements(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = [];
    for (const el of Array.from(document.body.querySelectorAll<HTMLElement>('*'))) {
      const style = getComputedStyle(el);
      const clipsX = style.overflowX === 'hidden' || style.overflowX === 'clip';
      if (!clipsX || el.clientWidth <= 1) continue; // sr-only is 1px wide
      if (el.scrollWidth <= el.clientWidth + 1) continue;
      if (el.closest('[title]')) continue; // truncated on purpose, full text on hover
      const text = (el.textContent ?? '').trim().slice(0, 60);
      out.push(
        `<${el.tagName.toLowerCase()} class="${el.className}"> "${text}" ${el.scrollWidth}>${el.clientWidth}`,
      );
    }
    return out;
  });
}

for (const story of stories) {
  for (const combo of COMBOS) {
    test(`${story.id} · ${combo.name}`, async ({ page }) => {
      const errors: string[] = [];
      page.on('console', (m) => {
        if (m.type() === 'error') errors.push(m.text());
      });
      page.on('pageerror', (e) => errors.push(e.message));

      await page.setViewportSize(combo.viewport);
      await page.goto(`/iframe.html?id=${story.id}&viewMode=story&globals=${combo.globals}`);
      await page.locator('#storybook-root > *').first().waitFor();
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(400); // let open/close animations settle

      expect(await clippedElements(page), 'clipped text').toEqual([]);
      const pageScroll = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(pageScroll, 'horizontal page scroll (px)').toBeLessThanOrEqual(0);

      const axe = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
        .disableRules(AXE_EXCEPTIONS[story.id] ?? [])
        .analyze();
      expect(
        axe.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`),
        'axe WCAG 2.2 AA',
      ).toEqual([]);

      expect(errors, 'console errors').toEqual([]);

      if (combo.name !== 'en-dark' || story.id.startsWith('foundations')) {
        await page.screenshot({
          path: path.join(
            test.info().project.outputDir,
            'storybook',
            `${story.id}.${combo.name}.png`,
          ),
          fullPage: true,
        });
      }
    });
  }
}
