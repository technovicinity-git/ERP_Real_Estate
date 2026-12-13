// The signed-in user's security settings: two-step verification (09 §1, P1-03).
import { getTranslator } from '@nexus/i18n';
import { PageHeader } from '@nexus/ui';
import type { Metadata } from 'next';

import { SecuritySettings } from '../../../../features/account/SecuritySettings';
import { getRequestLocale } from '../../../../lib/locale';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslator(await getRequestLocale());
  return { title: `${t('security.title')} · ${t('app.name')}`, robots: { index: false } };
}

export default async function SecurityPage() {
  const t = await getTranslator(await getRequestLocale());
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4">
      <PageHeader title={t('security.title')} description={t('security.description')} />
      <SecuritySettings />
    </div>
  );
}
