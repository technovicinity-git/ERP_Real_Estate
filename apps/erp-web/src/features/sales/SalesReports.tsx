'use client';
// Sales report index (P7-06), menu Sales ▸ Sales reports: the sales reports the user may run
// (sales register, receivables aging, VAT output summary), each with what its figures cover.
import { useI18n } from '@nexus/i18n/react';

import { RequirePermission } from '../admin/common';
import { ReportsList } from '../reports/ReportsList';

export function SalesReports() {
  const { t } = useI18n();
  return (
    <RequirePermission permission="menu.sal.reports">
      <ReportsList
        category="sales"
        title={t('sal.reports.title')}
        description={t('sal.reports.description')}
      />
    </RequirePermission>
  );
}
