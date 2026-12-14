'use client';
// Fleet monitoring (docs/04 §6, P3-14): every instance's heartbeat health, version and drift,
// users vs the licensed limit, disk, errors and backups, with the open alerts by severity. Rules
// run every 10 minutes on the server; "Run rules now" runs them at once.
import type { FleetInstance } from '@nexus/control-contracts';
import { useI18n } from '@nexus/i18n/react';
import {
  Badge,
  Button,
  DateText,
  EmptyState,
  PageHeader,
  StatCard,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  toast,
} from '@nexus/ui';
import Link from 'next/link';

import { useVendorPermissions } from '../auth/hooks';
import { camel, ErrorAlert, QueryBlock } from '../console/common';
import { useEvaluateRules, useMonitoring } from './hooks';

const HEARTBEAT_TONE: Record<FleetInstance['heartbeat'], 'secondary' | 'outline' | 'destructive'> =
  {
    ok: 'secondary',
    late: 'outline',
    missing: 'destructive',
    lost: 'destructive',
    never: 'outline',
  };

export function MonitoringPage() {
  const { t, locale } = useI18n();
  const data = useMonitoring();
  const evaluate = useEvaluateRules();
  const can = useVendorPermissions();
  const o = data.data;
  return (
    <div className="mx-auto flex max-w-7xl flex-col gap-4">
      <PageHeader
        title={t('cp.monitoring.title')}
        description={t('cp.monitoring.description')}
        actions={
          can.has('cp.monitoring.read') ? (
            <Button
              size="sm"
              variant="outline"
              disabled={evaluate.isPending}
              onClick={() =>
                evaluate.mutate(undefined, {
                  onSuccess: (r) =>
                    toast.success(
                      t('cp.monitoring.evaluated', { opened: r.opened, resolved: r.resolved }),
                    ),
                })
              }
            >
              {t('cp.monitoring.runRules')}
            </Button>
          ) : null
        }
      />
      <ErrorAlert error={evaluate.error} />
      <QueryBlock
        isPending={data.isPending}
        error={data.error}
        onRetry={() => void data.refetch()}
        rows={6}
      >
        {o ? (
          <>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <StatCard label={t('cp.monitoring.instances')} value={String(o.counts.instances)} />
              <StatCard label={t('cp.monitoring.healthy')} value={String(o.counts.healthy)} />
              <StatCard
                label={t('cp.monitoring.noHeartbeat')}
                value={String(o.counts.heartbeatMissing)}
              />
              <StatCard
                label={t('cp.monitoring.criticalAlerts')}
                value={String(o.counts.critical)}
              />
            </div>
            <p className="text-sm text-muted-foreground">
              {t('cp.monitoring.latest', { version: o.latestStable ?? '—' })} ·{' '}
              {o.evaluatedAt ? (
                <>
                  {t('cp.monitoring.lastRun')}{' '}
                  <DateText value={o.evaluatedAt} locale={locale} mode="datetime" />
                </>
              ) : (
                t('cp.monitoring.neverRun')
              )}
            </p>
            {o.instances.length === 0 ? (
              <EmptyState
                title={t('cp.monitoring.empty')}
                description={t('cp.monitoring.emptyHint')}
              />
            ) : (
              <div className="relative overflow-x-auto rounded-card border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead scope="col">{t('cp.monitoring.instance')}</TableHead>
                      <TableHead scope="col">{t('cp.monitoring.heartbeat')}</TableHead>
                      <TableHead scope="col">{t('cp.monitoring.version')}</TableHead>
                      <TableHead scope="col" className="hidden md:table-cell">
                        {t('cp.monitoring.users')}
                      </TableHead>
                      <TableHead scope="col" className="hidden lg:table-cell">
                        {t('cp.monitoring.disk')}
                      </TableHead>
                      <TableHead scope="col" className="hidden lg:table-cell">
                        {t('cp.monitoring.backup')}
                      </TableHead>
                      <TableHead scope="col">{t('cp.monitoring.alerts')}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {o.instances.map((i) => (
                      <TableRow key={i.id}>
                        <TableCell>
                          <Link
                            href={`/instances/${i.id}`}
                            className="font-medium underline-offset-4 hover:underline"
                          >
                            {i.clientName} · {i.name}
                          </Link>
                          <span className="block text-xs text-muted-foreground">
                            {t(`cp.instances.env.${i.env}` as 'cp.instances.env.prod')}
                          </span>
                        </TableCell>
                        <TableCell>
                          <Badge variant={HEARTBEAT_TONE[i.heartbeat]}>
                            {t(`cp.monitoring.hb.${i.heartbeat}`)}
                          </Badge>
                          {i.lastHeartbeatAt ? (
                            <span className="block text-xs text-muted-foreground">
                              <DateText value={i.lastHeartbeatAt} locale={locale} mode="datetime" />
                            </span>
                          ) : null}
                        </TableCell>
                        <TableCell>
                          {i.runtimeVersion ?? '—'}
                          {i.versionsBehind ? (
                            <span className="block text-xs text-muted-foreground">
                              {t('cp.monitoring.behind', { n: i.versionsBehind })}
                            </span>
                          ) : null}
                        </TableCell>
                        <TableCell className="hidden md:table-cell">
                          {i.namedUsers ?? '—'} / {i.userLimit ?? '—'}
                        </TableCell>
                        <TableCell className="hidden lg:table-cell">
                          {i.diskFreePct === null
                            ? '—'
                            : t('cp.monitoring.diskFree', { pct: i.diskFreePct })}
                        </TableCell>
                        <TableCell className="hidden lg:table-cell">
                          {i.backupOk === null
                            ? '—'
                            : i.backupOk
                              ? t('cp.monitoring.backupOk')
                              : t('cp.monitoring.backupFailed')}
                        </TableCell>
                        <TableCell>
                          {i.openAlerts ? <Badge variant="destructive">{i.openAlerts}</Badge> : '0'}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
            <section aria-labelledby="mon-alerts" className="flex flex-col gap-2">
              <h2 id="mon-alerts" className="text-base font-semibold">
                {t('cp.monitoring.openAlerts', { n: o.alerts.length })}
              </h2>
              {o.alerts.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t('cp.alerts.empty')}</p>
              ) : (
                <ul className="flex flex-col gap-1 text-sm">
                  {o.alerts.slice(0, 50).map((a) => (
                    <li key={a.id} className="flex flex-wrap items-center gap-2">
                      <Badge
                        variant={
                          a.severity === 'critical'
                            ? 'destructive'
                            : a.severity === 'warning'
                              ? 'outline'
                              : 'secondary'
                        }
                      >
                        {t(`cp.monitoring.severity.${a.severity}`)}
                      </Badge>
                      <span>{t(`cp.alerts.kind.${camel(a.kind)}` as 'cp.alerts.kind.replay')}</span>
                      <span className="text-xs text-muted-foreground">
                        <DateText value={a.createdAt} locale={locale} mode="datetime" />
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              <div>
                <Link href="/alerts" className="text-sm underline-offset-4 hover:underline">
                  {t('cp.monitoring.manageAlerts')}
                </Link>
              </div>
            </section>
          </>
        ) : null}
      </QueryBlock>
    </div>
  );
}
