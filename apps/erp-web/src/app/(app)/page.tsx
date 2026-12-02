// Home (dashboard placeholder) inside the app shell. Real dashboards come from metadata
// (`Dashboard`, docs/03 §2) later.
import { getTranslator, LOCALE_NAMES } from '@nexus/i18n';
import { PageHeader } from '@nexus/ui';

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
    </div>
  );
}
