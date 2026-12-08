'use client';
// Report catalogue (P2-15): the reports the user may run, by category, each with what its figures
// cover (P5b-13 report index). A module's index shows one category (`category`).
import { useReports } from '@nexus/api-client';
import { resolveText } from '@nexus/core-metadata';
import { useI18n } from '@nexus/i18n/react';
import { Card, CardContent, EmptyState, PageHeader } from '@nexus/ui';
import Link from 'next/link';

import { QueryState } from '../admin/common';

export function ReportsList({
  category,
  title,
  description,
}: {
  category?: string;
  title?: string;
  description?: string;
} = {}) {
  const { t, locale } = useI18n();
  const reports = useReports();
  const items = (reports.data?.items ?? []).filter((r) => !category || r.category === category);
  const byCategory = new Map<string, typeof items>();
  for (const r of items) byCategory.set(r.category, [...(byCategory.get(r.category) ?? []), r]);
  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title={title ?? t('reports.title')}
        description={description ?? t('reports.description')}
      />
      <QueryState
        isPending={reports.isPending}
        error={reports.error}
        onRetry={() => void reports.refetch()}
      >
        {reports.data && !items.length ? <EmptyState title={t('reports.empty')} /> : null}
        {[...byCategory.entries()].map(([cat, list]) => (
          <section key={cat} className="flex flex-col gap-2">
            {byCategory.size > 1 || !category ? (
              <h2 className="text-sm font-semibold text-muted-foreground uppercase">
                {cat.replace(/_/g, ' ')}
              </h2>
            ) : null}
            <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {list.map((r) => (
                <li key={r.key}>
                  <Card className="h-full">
                    <CardContent className="flex flex-col gap-1 pt-6">
                      <Link
                        href={`/reports/${r.key}`}
                        className="font-medium text-primary underline-offset-4 hover:underline"
                      >
                        {resolveText(r.label, locale)}
                      </Link>
                      {r.description ? (
                        <p className="text-sm text-muted-foreground">
                          {resolveText(r.description, locale)}
                        </p>
                      ) : null}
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
