// An agent's commission on a booking with its payout stages (P5-13).
import { getTranslator } from '@nexus/i18n';
import type { Metadata } from 'next';

import { RequirePermission } from '../../../../../features/admin/common';
import { CommissionPage } from '../../../../../features/real-estate/agents/CommissionPage';
import { getRequestLocale } from '../../../../../lib/locale';

interface Props {
  params: Promise<{ id: string }>;
}

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslator(await getRequestLocale());
  return { title: `${t('re.commission.title')} · ${t('app.name')}`, robots: { index: false } };
}

export default async function Page({ params }: Props) {
  const { id } = await params;
  return (
    <RequirePermission permission="re.commission.read">
      <CommissionPage id={id} />
    </RequirePermission>
  );
}
