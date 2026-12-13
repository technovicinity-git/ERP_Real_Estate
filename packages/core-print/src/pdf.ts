// HTML → PDF with headless Chromium (docs/03 §11, P2-14). Runs only in the worker image (02 §7:
// Chromium can't run in the distroless API image). The page gets no JavaScript and no network:
// every request except data: URLs is aborted, so a template can't fetch or leak anything.
import { type Browser, chromium } from 'playwright-core';

import { type PdfInfo, stampPdfInfo } from './pdf-info.js';
import { paperSize, type RenderedPrint } from './render.js';

export interface PdfOptions {
  paper: Parameters<typeof paperSize>[0];
  marginsMm: { top: number; right: number; bottom: number; left: number };
  /** Document information to stamp (the instance build watermark, 05 §7). */
  info?: PdfInfo;
}

export class PdfRenderer {
  private browser: Promise<Browser> | null = null;

  constructor(
    private readonly launch: () => Promise<Browser> = () => chromium.launch({ headless: true }),
    /** Document information stamped on every PDF without its own (the build watermark). */
    private readonly defaultInfo?: () => PdfInfo,
  ) {}

  private getBrowser(): Promise<Browser> {
    this.browser ??= this.launch().catch((error: unknown) => {
      this.browser = null;
      throw error;
    });
    return this.browser;
  }

  async render(doc: RenderedPrint, options: PdfOptions): Promise<Buffer> {
    const browser = await this.getBrowser();
    const context = await browser.newContext({ javaScriptEnabled: false, offline: true });
    try {
      await context.route('**/*', (route) =>
        route.request().url().startsWith('data:')
          ? route.continue()
          : route.abort('blockedbyclient'),
      );
      const page = await context.newPage();
      await page.setContent(doc.html, { waitUntil: 'load' });
      // Fonts are data URLs: wait until they are ready so Bangla never falls back.
      await page.evaluate('document.fonts.ready.then(() => true)').catch(() => undefined);
      const [w, h] = paperSize(options.paper);
      const m = options.marginsMm;
      const pdf = await page.pdf({
        width: `${w}mm`,
        height: `${h}mm`,
        printBackground: true,
        displayHeaderFooter: true,
        headerTemplate: doc.headerHtml,
        footerTemplate: doc.footerHtml,
        margin: {
          top: `${m.top}mm`,
          right: `${m.right}mm`,
          bottom: `${m.bottom}mm`,
          left: `${m.left}mm`,
        },
        preferCSSPageSize: true,
      });
      const info = options.info ?? this.defaultInfo?.();
      return info ? stampPdfInfo(pdf, info) : pdf;
    } finally {
      await context.close();
    }
  }

  async close() {
    const b = await this.browser?.catch(() => null);
    this.browser = null;
    await b?.close();
  }
}
