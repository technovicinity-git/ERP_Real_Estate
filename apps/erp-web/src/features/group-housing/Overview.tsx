'use client';
// Group housing overview and report index (08-MODULES/group-housing.md §12, P5b-13). The overview
// is the company dashboard `gh.company_home` (pipeline, this month's collection, needs-attention
// tiles that open the screen to act on); each widget shows only when the user may run its report.
// The report index lists every group-housing report the user may run with what it covers.
import { useI18n } from '@nexus/i18n/react';
import { PageHeader } from '@nexus/ui';

import { RequirePermission } from '../admin/common';
import { DashboardView } from '../dashboards/DashboardView';
import { ReportsList } from '../reports/ReportsList';

export const COMPANY_DASHBOARD = 'gh.company_home';

export function GroupHousingOverview() {
  const { t } = useI18n();
  return (
    <RequirePermission permission={`dashboard.${COMPANY_DASHBOARD}`}>
      <div className="flex flex-col gap-4">
        <PageHeader title={t('gh.overview.title')} description={t('gh.overview.description')} />
        <DashboardView dashboardKey={COMPANY_DASHBOARD} />
      </div>
    </RequirePermission>
  );
}

export function GroupHousingReports() {
  const { t } = useI18n();
  return (
    <RequirePermission permission="gh.report.read">
      <ReportsList
        category="group_housing"
        title={t('gh.reports.title')}
        description={t('gh.reports.description')}
      />
    </RequirePermission>
  );
}
