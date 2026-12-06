// Lead capture keys (P5-05), menu CRM ▸ Lead capture keys: website/Facebook forms post enquiries
// with one of these keys. A new key is shown once.
import { getTranslator } from '@nexus/i18n';
import type { Metadata } from 'next';

import { RequirePermission } from '../../../../features/admin/common';
import { CaptureKeys } from '../../../../features/crm/CaptureKeys';
import { getRequestLocale } from '../../../../lib/locale';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslator(await getRequestLocale());
  return { title: `${t('crm.keys.title')} · ${t('app.name')}`, robots: { index: false } };
}

export default function Page() {
  return (
    <RequirePermission permission="crm.capture_key.read">
      <CaptureKeys />
    </RequirePermission>
  );
}
