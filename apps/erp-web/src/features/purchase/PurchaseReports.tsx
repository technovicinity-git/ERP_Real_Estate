'use client';
// Purchase report index (P6-07), menu Purchase ▸ Purchase reports: the purchase reports the user
// may run (requisition status, order register, pending deliveries, price history and summary,
// contractor bill summary), each with what its figures cover.
import { useI18n } from '@nexus/i18n/react';

import { RequirePermission } from '../admin/common';
import { ReportsList } from '../reports/ReportsList';

export function PurchaseReports() {
  const { t } = useI18n();
  return (
    <RequirePermission permission="menu.pur.reports">
      <ReportsList
        category="purchase"
        title={t('pur.reports.title')}
        description={t('pur.reports.description')}
      />
    </RequirePermission>
  );
}
