// Home inside the app shell: the user's dashboard (P2-16 — the first one their permissions allow).
import { getTranslator, LOCALE_NAMES } from '@nexus/i18n';
import { PageHeader } from '@nexus/ui';

import { HomeDashboard } from '../../features/dashboards/DashboardView';
import { SetupCard } from '../../features/setup/SetupCard';
import { CurrentCompany } from '../../features/shell/CurrentCompany';
import { FavoriteToggle } from '../../features/shell/FavoriteToggle';
import { getRequestLocale } from '../../lib/locale';

export default async function HomePage() {
  const locale = await getRequestLocale();
  const t = await getTranslator(locale);

  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader
        title={t('home.title')}
        description={t('home.description')}
        actions={<FavoriteToggle />}
        meta={
          <>
            <CurrentCompany />
            <span data-testid="current-language">
              {t('home.currentLanguage', { language: LOCALE_NAMES[locale] })}
            </span>
          </>
        }
      />
      <SetupCard />
      <HomeDashboard />
    </div>
  );
}
