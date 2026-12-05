'use client';
// Report catalogue (P2-15): the reports the user may run, by category.
import { useReports } from '@nexus/api-client';
import { resolveText } from '@nexus/core-metadata';
import { useI18n } from '@nexus/i18n/react';
import { Card, CardContent, EmptyState, PageHeader } from '@nexus/ui';
import Link from 'next/link';

import { QueryState } from '../admin/common';

export function ReportsList() {
  const { t, locale } = useI18n();
  const reports = useReports();
  const byCategory = new Map<string, NonNullable<typeof reports.data>['items']>();
  for (const r of reports.data?.items ?? [])
    byCategory.set(r.category, [...(byCategory.get(r.category) ?? []), r]);
  return (
    <div className="flex flex-col gap-4">
      <PageHeader title={t('reports.title')} description={t('reports.description')} />
      <QueryState
        isPending={reports.isPending}
        error={reports.error}
        onRetry={() => void reports.refetch()}
      >
        {reports.data && !reports.data.items.length ? (
          <EmptyState title={t('reports.empty')} />
        ) : null}
        {[...byCategory.entries()].map(([category, items]) => (
          <section key={category} className="flex flex-col gap-2">
            <h2 className="text-sm font-semibold text-muted-foreground uppercase">
              {category.replace(/_/g, ' ')}
            </h2>
            <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {items.map((r) => (
                <li key={r.key}>
                  <Card className="h-full">
                    <CardContent className="pt-6">
                      <Link
                        href={`/reports/${r.key}`}
                        className="font-medium text-primary underline-offset-4 hover:underline"
                      >
                        {resolveText(r.label, locale)}
                      </Link>
                    </CardContent>
                  </Card>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </QueryState>
    </div>
  );
}
