// General ledger (P4-07): the reports screen opened on the account ledger.
import { getTranslator } from '@nexus/i18n';
import type { Metadata } from 'next';

import { FinancialReports } from '../../../../features/accounting/FinancialReports';
import { RequirePermission } from '../../../../features/admin/common';
import { getRequestLocale } from '../../../../lib/locale';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslator(await getRequestLocale());
  return {
    title: `${t('acc.reports.kind.generalLedger')} · ${t('app.name')}`,
    robots: { index: false },
  };
}

export default function Page() {
  return (
    <RequirePermission permission="menu.acc.ledger">
      <FinancialReports initial="general_ledger" />
    </RequirePermission>
  );
}
