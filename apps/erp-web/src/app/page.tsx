// Placeholder home, built from the design system. The real app shell (AppShell + Sidebar,
// company switcher, metadata menu) is P0-11.
import { getTranslator, LOCALE_NAMES } from '@nexus/i18n';
import { PageHeader, Topbar } from '@nexus/ui';

import { LanguageToggle } from '../features/shell/LanguageToggle';
import { ThemeToggle } from '../features/shell/ThemeToggle';
import { getRequestLocale } from '../lib/locale';

export default async function HomePage() {
  const locale = await getRequestLocale();
  const t = await getTranslator(locale);

  return (
    <div className="min-h-dvh">
      <Topbar
        start={<span className="text-base font-semibold">{t('app.name')}</span>}
        end={
          <div className="flex items-center gap-2">
            <ThemeToggle />
            <LanguageToggle />
          </div>
        }
      />
      <main id="main" tabIndex={-1} className="mx-auto max-w-5xl px-4 py-10 outline-none">
        <PageHeader
          title={t('home.title')}
          description={t('home.description')}
          meta={
            <span data-testid="current-language">
              {t('home.currentLanguage', { language: LOCALE_NAMES[locale] })}
            </span>
          }
        />
      </main>
    </div>
  );
}
