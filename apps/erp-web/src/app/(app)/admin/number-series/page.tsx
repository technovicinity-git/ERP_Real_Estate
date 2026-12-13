// Number series (P1-09, 03 §10). The API checks every request; this guard only spares the user a
// screen they can't use.
import { getTranslator } from '@nexus/i18n';
import type { Metadata } from 'next';

import { RequirePermission } from '../../../../features/admin/common';
import { NumberSeries } from '../../../../features/admin/number-series/NumberSeries';
import { getRequestLocale } from '../../../../lib/locale';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslator(await getRequestLocale());
  return { title: `${t('admin.numbering.title')} · ${t('app.name')}`, robots: { index: false } };
}

export default function Page() {
  return (
    <RequirePermission permission="core.number_series.read">
      <NumberSeries />
    </RequirePermission>
  );
}
