// Bank reconciliation (P4-05).
import { getTranslator } from '@nexus/i18n';
import type { Metadata } from 'next';

import { BankReconciliation } from '../../../../features/accounting/BankReconciliation';
import { RequirePermission } from '../../../../features/admin/common';
import { getRequestLocale } from '../../../../lib/locale';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslator(await getRequestLocale());
  return { title: `${t('acc.recon.title')} · ${t('app.name')}`, robots: { index: false } };
}

export default function Page() {
  return (
    <RequirePermission permission="menu.acc.reconciliation">
      <BankReconciliation />
    </RequirePermission>
  );
}
