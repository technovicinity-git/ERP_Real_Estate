// Leads (P5-05), menu CRM ▸ Leads: all leads, the pipeline kanban and follow-ups (metadata views).
import { getTranslator } from '@nexus/i18n';
import type { Metadata } from 'next';

import { RequirePermission } from '../../../../features/admin/common';
import { EntityListPage } from '../../../../features/metadata/EntityListPage';
import { getRequestLocale } from '../../../../lib/locale';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslator(await getRequestLocale());
  return { title: `${t('crm.leads')} · ${t('app.name')}`, robots: { index: false } };
}

export default function Page() {
  return (
    <RequirePermission permission="crm.lead.read">
      <EntityListPage entityKey="crm.lead" />
    </RequirePermission>
  );
}
