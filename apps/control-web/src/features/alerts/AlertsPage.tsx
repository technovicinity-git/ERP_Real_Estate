'use client';
// Open license alerts (05 §4, 04 §6): duplicate fingerprints, mismatches, revoked licenses still
// used, bad signatures, replays, over the user limit. Resolve once handled.
import { useI18n } from '@nexus/i18n/react';
import {
  Button,
  DateText,
  EmptyState,
  PageHeader,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  toast,
} from '@nexus/ui';
import Link from 'next/link';

import { camel, ErrorAlert, QueryBlock } from '../console/common';
import { useAlerts, useResolveAlert } from '../console/hooks';

export function AlertsPage() {
  const { t, locale } = useI18n();
  const alerts = useAlerts();
  const resolve = useResolveAlert();
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4">
      <PageHeader title={t('cp.alerts.title')} description={t('cp.alerts.description')} />
      <ErrorAlert error={resolve.error} />
      <QueryBlock
        isPending={alerts.isPending}
        error={alerts.error}
        onRetry={() => void alerts.refetch()}
      >
        {alerts.data?.length === 0 ? (
          <EmptyState title={t('cp.alerts.empty')} description={t('cp.alerts.emptyHint')} />
        ) : (
          <div className="relative overflow-x-auto rounded-card border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead scope="col">{t('cp.alerts.what')}</TableHead>
                  <TableHead scope="col">{t('cp.alerts.when')}</TableHead>
                  <TableHead scope="col">{t('cp.alerts.instance')}</TableHead>
                  <TableHead scope="col">
                    <span className="sr-only">{t('cp.actions')}</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {alerts.data?.map((a) => (
                  <TableRow key={a.id}>
                    <TableCell className="font-medium">
                      {t(`cp.alerts.kind.${camel(a.kind)}` as 'cp.alerts.kind.replay')}
                    </TableCell>
                    <TableCell>
                      <DateText value={a.createdAt} locale={locale} mode="datetime" />
                    </TableCell>
                    <TableCell>
                      {a.instanceId ? (
                        <Link
                          href={`/instances/${a.instanceId}`}
                          className="underline-offset-4 hover:underline"
                        >
                          {t('cp.alerts.open')}
                        </Link>
                      ) : (
                        '—'
                      )}
                    </TableCell>
                    <TableCell className="text-end">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={resolve.isPending}
                        onClick={() =>
                          resolve.mutate(a.id, {
                            onSuccess: () => toast.success(t('cp.alerts.resolvedToast')),
                          })
                        }
                      >
                        {t('cp.alerts.resolve')}
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </QueryBlock>
    </div>
  );
}
