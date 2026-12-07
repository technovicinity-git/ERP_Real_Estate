// Print template → HTML (docs/03 §11, P2-14). Handlebars in an isolated environment with a fixed
// set of helpers (`knownHelpersOnly`: a template can call nothing else), prototype access off,
// HTML-escaped values. The document carries its own fonts (Inter + Noto Sans Bengali, embedded),
// the paper size and margins, and a CSP that allows no scripts and no network: images only as
// data: URLs (assets are resolved to data URLs before rendering).
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

import type { PrintTemplate } from '@nexus/core-metadata';
import { formatDate, formatMoney, formatNumber, toBanglaDigits } from '@nexus/i18n';
import Handlebars from 'handlebars';

import { barcodeSvg, qrSvg } from './codes.js';
import { amountInWords } from './words.js';

export type PrintLocale = 'en' | 'bn';

export interface PrintData {
  /** The record's field values (flat, as the API returns them). */
  record: Record<string, unknown>;
  /** Child rows by table-field key (installments, lines…). */
  children?: Record<string, Record<string, unknown>[]>;
  /** Lookup titles (`{ project_id: { <id>: 'Green View' } }`). */
  titles?: Record<string, Record<string, string>>;
  company?: Record<string, unknown>;
  user?: Record<string, unknown>;
  today: string;
  /**
   * Values a module computes for a template (P5-17): a sale's schedule, receipts and totals for
   * the customer statement. Top-level names in the template; they never replace `record`,
   * `company`, `user`, `today` or `locale`.
   */
  extra?: Record<string, unknown>;
}

export interface RenderOptions {
  locale: PrintLocale;
  /** Label overrides / template texts for `{{t "key"}}`. */
  translations?: Record<string, string>;
  /** Asset name → data URL (logo, signature…). */
  assets?: Record<string, string>;
}

export interface RenderedPrint {
  html: string;
  /** Chromium header/footer templates (page numbers via `pageNumber`/`totalPages` classes). */
  headerHtml: string;
  footerHtml: string;
}

const KNOWN_HELPERS = {
  money: true,
  amountInWords: true,
  date: true,
  number: true,
  bnDigits: true,
  qr: true,
  barcode: true,
  t: true,
  asset: true,
  ifEq: true,
  title: true,
} as const;

/** The helpers a template may call (and nothing else). */
export const PRINT_HELPERS = Object.keys(KNOWN_HELPERS) as (keyof typeof KNOWN_HELPERS)[];

const require = createRequire(import.meta.url);

let fontCss: string | null = null;
/** @font-face rules with the fonts embedded (data URLs), loaded once. */
export function embeddedFontCss(): string {
  if (fontCss) return fontCss;
  const face = (family: string, pkg: string, file: string, weight: number) => {
    const path = require.resolve(`${pkg}/files/${file}`);
    const data = readFileSync(path).toString('base64');
    return `@font-face{font-family:'${family}';font-weight:${weight};font-style:normal;src:url(data:font/woff2;base64,${data}) format('woff2');}`;
  };
  fontCss = [
    face('Inter', '@fontsource/inter', 'inter-latin-400-normal.woff2', 400),
    face('Inter', '@fontsource/inter', 'inter-latin-700-normal.woff2', 700),
    face(
      'Noto Sans Bengali',
      '@fontsource/noto-sans-bengali',
      'noto-sans-bengali-bengali-400-normal.woff2',
      400,
    ),
    face(
      'Noto Sans Bengali',
      '@fontsource/noto-sans-bengali',
      'noto-sans-bengali-bengali-700-normal.woff2',
      700,
    ),
  ].join('');
  return fontCss;
}

const text = (v: unknown) =>
  v === null || v === undefined
    ? ''
    : typeof v === 'string'
      ? v
      : typeof v === 'number' || typeof v === 'boolean'
        ? String(v)
        : JSON.stringify(v);

function environment(options: RenderOptions, data: PrintData) {
  const hb = Handlebars.create();
  // Built-ins a template doesn't need: `log` writes to the server log, `lookup` reads by name.
  hb.unregisterHelper('log');
  hb.unregisterHelper('lookup');
  const locale = options.locale;
  const digits = locale === 'bn' ? 'beng' : 'latn';
  const isOptions = (v: unknown) =>
    typeof v === 'object' && v !== null && 'hash' in v && 'data' in v;
  hb.registerHelper('money', (value: unknown, currency: unknown) => {
    if (value === null || value === undefined || value === '') return '';
    return formatMoney(text(value), {
      locale,
      digits,
      ...(typeof currency === 'string' ? { currency } : {}),
    });
  });
  hb.registerHelper('amountInWords', (value: unknown) =>
    value === null || value === undefined || value === '' ? '' : amountInWords(text(value), locale),
  );
  hb.registerHelper('date', (value: unknown) =>
    typeof value === 'string' && value ? formatDate(value, { locale }) : '',
  );
  hb.registerHelper('number', (value: unknown) =>
    value === null || value === undefined || value === ''
      ? ''
      : formatNumber(text(value), { locale, digits }),
  );
  hb.registerHelper('bnDigits', (value: unknown) => toBanglaDigits(text(value)));
  hb.registerHelper(
    'qr',
    (value: unknown, size: unknown) =>
      new hb.SafeString(qrSvg(text(value), typeof size === 'number' ? size : 24)),
  );
  hb.registerHelper('barcode', (value: unknown) => new hb.SafeString(barcodeSvg(text(value))));
  hb.registerHelper('t', (key: unknown) => {
    const k = text(key);
    return options.translations?.[k] ?? k;
  });
  hb.registerHelper('asset', (name: unknown) => options.assets?.[text(name)] ?? '');
  hb.registerHelper(
    'title',
    (field: unknown, id: unknown) => data.titles?.[text(field)]?.[text(id)] ?? '',
  );
  hb.registerHelper(
    'ifEq',
    function (this: unknown, a: unknown, b: unknown, opts: Handlebars.HelperOptions) {
      if (!isOptions(opts)) return '';
      return text(a) === text(b) ? opts.fn(this) : opts.inverse(this);
    },
  );
  return hb;
}

/** A template that doesn't compile or calls something it may not (shown to the Studio author). */
export class PrintTemplateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PrintTemplateError';
  }
}

function compile(hb: typeof Handlebars, source: string) {
  const fn = hb.compile(source, {
    knownHelpers: KNOWN_HELPERS,
    knownHelpersOnly: true,
    noEscape: false,
    strict: false,
  });
  return (context: unknown) => {
    try {
      return fn(context, {
        allowProtoPropertiesByDefault: false,
        allowProtoMethodsByDefault: false,
      });
    } catch (error) {
      throw new PrintTemplateError(
        `Template error: ${error instanceof Error ? error.message : String(error)} (only these helpers exist: ${Object.keys(KNOWN_HELPERS).join(', ')}, each, if, unless, with)`,
      );
    }
  };
}

const PAPER: Record<string, [number, number]> = {
  A4: [210, 297],
  A5: [148, 210],
  Letter: [216, 279],
  Legal: [216, 356],
};

/** Paper size in millimetres after orientation. */
export function paperSize(t: Pick<PrintTemplate, 'paper' | 'orientation'>): [number, number] {
  const [w, h] =
    typeof t.paper === 'string' ? PAPER[t.paper]! : [t.paper.widthMm, t.paper.heightMm];
  return t.orientation === 'landscape' ? [h, w] : [w, h];
}

const CSP =
  "default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:; script-src 'none'; base-uri 'none'; form-action 'none'";

export function renderPrint(
  template: PrintTemplate,
  data: PrintData,
  options: RenderOptions,
): RenderedPrint {
  const hb = environment(options, data);
  const context = {
    ...data.record,
    record: data.record,
    ...(data.children ?? {}),
    ...(data.extra ?? {}),
    company: data.company ?? {},
    user: data.user ?? {},
    today: data.today,
    locale: options.locale,
  };
  const [w, h] = paperSize(template);
  const m = template.marginsMm;
  const base = `${embeddedFontCss()}body{margin:0;font-family:'Inter','Noto Sans Bengali',sans-serif;font-size:11pt;color:#111;line-height:1.4;}table{border-collapse:collapse;}svg{display:inline-block;}`;
  const body = compile(hb, template.html)(context);
  const html = `<!doctype html><html lang="${options.locale}"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${CSP}"><title>${escapeHtml(template.label[options.locale] ?? template.label.en)}</title><style>@page{size:${w}mm ${h}mm;margin:${m.top}mm ${m.right}mm ${m.bottom}mm ${m.left}mm;}${base}${template.css}</style></head><body>${body}</body></html>`;
  const small = `<style>${base}.hf{width:100%;font-size:8pt;padding:0 ${m.left}mm;font-family:'Inter','Noto Sans Bengali',sans-serif;}</style>`;
  const headerHtml = template.header
    ? `${small}<div class="hf">${compile(hb, template.header)(context)}</div>`
    : '<span></span>';
  const pageNumbers = template.pageNumbers
    ? `<div style="text-align:right"><span class="pageNumber"></span> / <span class="totalPages"></span></div>`
    : '';
  const footerHtml =
    template.footer || pageNumbers
      ? `${small}<div class="hf">${template.footer ? compile(hb, template.footer)(context) : ''}${pageNumbers}</div>`
      : '<span></span>';
  return { html, headerHtml, footerHtml };
}

function escapeHtml(s: string) {
  return s.replace(
    /[&<>"]/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!,
  );
}
