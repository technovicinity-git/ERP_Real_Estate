import './globals.css';

import { getTranslator, loadMessages } from '@nexus/i18n';
import type { Metadata, Viewport } from 'next';
import { Inter, Noto_Sans_Bengali } from 'next/font/google';
import type { ReactNode } from 'react';

import { getBrandCss } from '../lib/branding';
import { getBuildTag } from '../lib/build';
import { getRequestLocale } from '../lib/locale';
import { getRequestPreferences } from '../lib/preferences';
import { Providers } from './providers';

// Fonts are downloaded at build time and self-hosted (docs/14 §2.1).
const inter = Inter({ subsets: ['latin'], variable: '--font-inter', display: 'swap' });
const bengali = Noto_Sans_Bengali({
  subsets: ['bengali'],
  variable: '--font-bengali',
  display: 'swap',
});

export async function generateMetadata(): Promise<Metadata> {
  const [t, build] = await Promise.all([
    getRequestLocale().then((locale) => getTranslator(locale)),
    getBuildTag(),
  ]);
  // The instance build watermark (05 §7, P9-03): <meta name="nexus-build">.
  return { title: t('app.name'), ...(build ? { other: { 'nexus-build': build } } : {}) };
}

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#ffffff' },
    { media: '(prefers-color-scheme: dark)', color: '#0a0a0a' },
  ],
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  const [locale, preferences] = await Promise.all([getRequestLocale(), getRequestPreferences()]);
  const messages = await loadMessages(locale);
  const brandCss = getBrandCss();
  const t = await getTranslator(locale);

  return (
    // suppressHydrationWarning: next-themes sets the theme class before hydration.
    <html
      lang={locale}
      data-density={preferences.density}
      className={`${inter.variable} ${bengali.variable}`}
      suppressHydrationWarning
    >
      {/* Client brand tokens (AA-adjusted), before first paint. Hex values only. */}
      <head>{brandCss ? <style id="brand-tokens">{brandCss}</style> : null}</head>
      <body>
        <Providers locale={locale} messages={messages} preferences={preferences}>
          {/* First focusable element: lets keyboard users skip the header (14 §8). */}
          <a
            href="#main"
            className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-background focus:px-4 focus:py-2 focus:ring-2 focus:ring-ring"
          >
            {t('shell.skipToContent')}
          </a>
          {children}
        </Providers>
      </body>
    </html>
  );
}
