// Placeholder home. The real app shell (sidebar, topbar, company switcher) is P0-11.
import { getTranslator, LOCALE_NAMES } from '@nexus/i18n';

import { LanguageToggle } from '../features/shell/LanguageToggle';
import { ThemeToggle } from '../features/shell/ThemeToggle';
import { getRequestLocale } from '../lib/locale';

export default async function HomePage() {
  const locale = await getRequestLocale();
  const t = await getTranslator(locale);

  return (
    <div className="min-h-dvh">
      <header className="border-b">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3 px-4 py-3">
          <span className="text-base font-semibold">{t('app.name')}</span>
          <div className="flex items-center gap-2">
            <ThemeToggle />
            <LanguageToggle />
          </div>
        </div>
      </header>
      <main id="main" tabIndex={-1} className="mx-auto max-w-5xl px-4 py-10 outline-none">
        <h1 className="text-2xl font-semibold tracking-tight">{t('home.title')}</h1>
        <p className="mt-2 max-w-prose text-muted-foreground">{t('home.description')}</p>
        <p className="mt-6 text-sm" data-testid="current-language">
          {t('home.currentLanguage', { language: LOCALE_NAMES[locale] })}
        </p>
      </main>
    </div>
  );
}
