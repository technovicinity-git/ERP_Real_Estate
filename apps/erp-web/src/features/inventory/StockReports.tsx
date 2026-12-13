'use client';
// Inventory report index (P6-02), menu Inventory ▸ Stock reports: the stock reports the user may
// run (stock balance, stock ledger), each with what its figures cover.
import { useI18n } from '@nexus/i18n/react';

import { RequirePermission } from '../admin/common';
import { ReportsList } from '../reports/ReportsList';

export function StockReports() {
  const { t } = useI18n();
  return (
    <RequirePermission permission="inv.stock.read">
      <ReportsList
        category="inventory"
        title={t('inv.reports.title')}
        description={t('inv.reports.description')}
      />
    </RequirePermission>
  );
}
