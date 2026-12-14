'use client';
// One instance (04 §1, 05 §3–4, P3-02/P3-04): what it is and where it runs, its licenses (issue
// from an active subscription → the activation key shown once; renew; revoke; allow a
// re-activation), its registry pull tokens (P9-04), and activity: activations, heartbeats, alerts
// and runtime updates (P9-06).
import type { Alert, LicenseRecord } from '@nexus/control-contracts';
import { useI18n } from '@nexus/i18n/react';
import { KeyIcon } from '@nexus/icons';
import {
  Breadcrumbs,
  Button,
  ConfirmDialog,
  DateText,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  EmptyState,
  InlineAlert,
  Input,
  PageHeader,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Textarea,
  toast,
} from '@nexus/ui';
import Link from 'next/link';
import { useId, useState } from 'react';

import { useVendorPermissions } from '../auth/hooks';
import { camel, ErrorAlert, QueryBlock, shortId, StatusPill } from '../console/common';
import {
  useAllowReactivation,
  useInstance,
  useInstanceActivity,
  useIssueLicense,
  useLicenses,
  useRenewLicense,
  useRevokeLicense,
  useSubscriptions,
} from '../console/hooks';
import { RegistryTokensSection } from './RegistryTokensSection';

export function InstancePage({ id }: { id: string }) {
  const { t, locale } = useI18n();
  const data = useInstance(id);
  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-6">
      <QueryBlock isPending={data.isPending} error={data.error} onRetry={() => void data.refetch()}>
        {data.data ? (
          <>
            <PageHeader
              breadcrumbs={
                <Breadcrumbs
                  label={t('cp.breadcrumbs')}
                  items={[
                    { label: t('cp.clients.title'), href: '/clients' },
                    { label: data.data.client.name, href: `/clients/${data.data.client.id}` },
                    { label: data.data.instance.name },
                  ]}
                />
              }
              title={data.data.instance.name}
              primaryAction={
                <Button asChild>
                  <Link href={`/instances/${id}/studio`}>{t('cp.studio.open')}</Link>
                </Button>
              }
              status={<StatusPill status={data.data.instance.status} />}
              meta={
                <dl className="flex flex-wrap gap-x-6 gap-y-1 text-sm">
                  <Fact
                    label={t('cp.instances.kind')}
                    value={t(`cp.instances.kinds.${data.data.instance.kind}`)}
                  />
                  <Fact
                    label={t('cp.instances.envLabel')}
                    value={t(`cp.instances.env.${data.data.instance.env}`)}
                  />
                  <Fact label={t('cp.instances.domain')} value={data.data.instance.domain ?? '—'} />
                  <Fact
                    label={t('cp.instances.runtime')}
                    value={data.data.instance.runtimeVersion ?? '—'}
                  />
                  <Fact
                    label={t('cp.instances.fingerprint')}
                    value={shortId(data.data.instance.fingerprintHash, 20)}
                  />
                  <Fact
                    label={t('cp.instances.lastHeartbeat')}
                    value={
                      data.data.instance.lastHeartbeatAt ? (
                        <DateText
                          value={data.data.instance.lastHeartbeatAt}
                          locale={locale}
                          mode="relative"
                        />
                      ) : (
                        t('cp.instances.never')
                      )
                    }
                  />
                </dl>
              }
            />
            <LicensesSection instanceId={id} clientId={data.data.client.id} />
            <RegistryTokensSection instanceId={id} />
            <ActivitySection instanceId={id} />
          </>
        ) : null}
      </QueryBlock>
    </div>
  );
}

function Fact({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex gap-1">
      <dt className="text-muted-foreground">{label}:</dt>
      <dd className="font-medium">{value}</dd>
    </div>
  );
}

function LicensesSection({ instanceId, clientId }: { instanceId: string; clientId: string }) {
  const { t, locale } = useI18n();
  const can = useVendorPermissions();
  const list = useLicenses(instanceId);
  const renew = useRenewLicense(instanceId);
  const allow = useAllowReactivation(instanceId);
  const [issuing, setIssuing] = useState(false);
  const [revoking, setRevoking] = useState<LicenseRecord | null>(null);
  const [key, setKey] = useState<string | null>(null);
  const live = (l: LicenseRecord) => l.status === 'active' || l.status === 'issued';
  return (
    <section className="flex flex-col gap-3" aria-labelledby="licenses-heading">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="licenses-heading" className="text-lg font-semibold">
          {t('cp.licenses.title')}
        </h2>
        {can.has('cp.license.issue') ? (
          <Button onClick={() => setIssuing(true)}>
            <KeyIcon size={16} />
            {t('cp.licenses.issue')}
          </Button>
        ) : null}
      </div>
      <ErrorAlert error={renew.error ?? allow.error} />
      {key ? <ActivationKeyNotice activationKey={key} onDone={() => setKey(null)} /> : null}
      <QueryBlock isPending={list.isPending} error={list.error} onRetry={() => void list.refetch()}>
        {list.data?.length === 0 ? (
          <EmptyState title={t('cp.licenses.empty')} description={t('cp.licenses.emptyHint')} />
        ) : (
          <div className="relative overflow-x-auto rounded-card border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead scope="col">{t('cp.licenses.lid')}</TableHead>
                  <TableHead scope="col">{t('cp.clients.status')}</TableHead>
                  <TableHead scope="col">{t('cp.licenses.features')}</TableHead>
                  <TableHead scope="col">{t('cp.licenses.expires')}</TableHead>
                  <TableHead scope="col">{t('cp.licenses.activated')}</TableHead>
                  <TableHead scope="col">
                    <span className="sr-only">{t('cp.actions')}</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {list.data?.map((l) => (
                  <TableRow key={l.id}>
                    <TableCell className="font-mono text-xs">
                      {shortId(l.lid, 16)}
                      <div className="text-muted-foreground">{l.kid}</div>
                    </TableCell>
                    <TableCell>
                      <StatusPill status={l.status} />
                      {l.revokeReason ? (
                        <div className="text-xs text-muted-foreground">{l.revokeReason}</div>
                      ) : null}
                    </TableCell>
                    <TableCell className="max-w-72 text-xs">
                      <div>{l.modules.join(', ')}</div>
                      <div className="text-muted-foreground">{l.features.join(', ') || '—'}</div>
                    </TableCell>
                    <TableCell>
                      <DateText value={l.expiresAt} locale={locale} />
                    </TableCell>
                    <TableCell>
                      {l.activatedAt ? (
                        <DateText value={l.activatedAt} locale={locale} />
                      ) : (
                        t('cp.licenses.notActivated')
                      )}
                    </TableCell>
                    <TableCell>
                      {live(l) ? (
                        <div className="flex flex-wrap justify-end gap-1">
                          {can.has('cp.license.issue') ? (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              disabled={renew.isPending}
                              onClick={() =>
                                renew.mutate(l.id, {
                                  onSuccess: (r) => {
                                    toast.success(t('cp.licenses.renewed'));
                                    setKey((r as { activationKey: string }).activationKey);
                                  },
                                })
                              }
                            >
                              {t('cp.licenses.renew')}
                            </Button>
                          ) : null}
                          {can.has('cp.license.issue') && l.fingerprint ? (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() =>
                                allow.mutate(l.id, {
                                  onSuccess: () =>
                                    toast.success(t('cp.licenses.reactivationAllowed')),
                                })
                              }
                            >
                              {t('cp.licenses.allowReactivation')}
                            </Button>
                          ) : null}
                          {can.has('cp.license.revoke') ? (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              className="text-danger"
                              onClick={() => setRevoking(l)}
                            >
                              {t('cp.licenses.revoke')}
                            </Button>
                          ) : null}
                        </div>
                      ) : null}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </QueryBlock>
      <IssueDialog
        instanceId={instanceId}
        clientId={clientId}
        open={issuing}
        onOpenChange={setIssuing}
        onIssued={setKey}
      />
      <RevokeDialog instanceId={instanceId} license={revoking} onClose={() => setRevoking(null)} />
    </section>
  );
}

/** The activation key, once: copy it now — only its hash is stored. */
function ActivationKeyNotice({
  activationKey,
  onDone,
}: {
  activationKey: string;
  onDone: () => void;
}) {
  const { t } = useI18n();
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(activationKey);
      toast.success(t('cp.licenses.keyCopied'));
    } catch {
      // Clipboard blocked: the key stays visible.
    }
  };
  return (
    <InlineAlert tone="warning">
      <div className="flex flex-col gap-2">
        <span>{t('cp.licenses.keyOnce')}</span>
        <code
          data-testid="activation-key"
          className="w-fit rounded-control bg-background px-2 py-1 font-mono text-sm select-all"
        >
          {activationKey}
        </code>
        <div className="flex gap-2">
          <Button type="button" size="sm" variant="outline" onClick={() => void copy()}>
            {t('cp.licenses.copyKey')}
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={onDone}>
            {t('cp.licenses.keySaved')}
          </Button>
        </div>
      </div>
    </InlineAlert>
  );
}

function IssueDialog({
  instanceId,
  clientId,
  open,
  onOpenChange,
  onIssued,
}: {
  instanceId: string;
  clientId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onIssued: (key: string) => void;
}) {
  const { t, locale } = useI18n();
  const subs = useSubscriptions(clientId);
  const issue = useIssueLicense(instanceId);
  const [subscriptionId, setSubscriptionId] = useState('');
  const [expiresOn, setExpiresOn] = useState('');
  const subId = useId();
  const expId = useId();
  const active = (subs.data ?? []).filter((s) => s.status === 'active');
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent closeLabel={t('cp.cancel')}>
        <DialogHeader>
          <DialogTitle>{t('cp.licenses.issue')}</DialogTitle>
          <DialogDescription>{t('cp.licenses.issueHint')}</DialogDescription>
        </DialogHeader>
        <ErrorAlert error={issue.error} />
        {subs.data && active.length === 0 ? (
          <InlineAlert tone="info">{t('cp.licenses.noActiveSubscription')}</InlineAlert>
        ) : null}
        <div className="flex flex-col gap-1.5">
          <label htmlFor={subId} className="text-sm font-medium">
            {t('cp.licenses.subscription')}
          </label>
          <Select value={subscriptionId} onValueChange={setSubscriptionId}>
            <SelectTrigger id={subId}>
              <SelectValue placeholder={t('form.select')} />
            </SelectTrigger>
            <SelectContent>
              {active.map((s) => (
                <SelectItem key={s.id} value={s.id}>
                  {t(`cp.plans.${s.plan}`)} · <DateText value={s.endsOn} locale={locale} />
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor={expId} className="text-sm font-medium">
            {t('cp.licenses.expiresOn')}
          </label>
          <Input
            id={expId}
            type="date"
            value={expiresOn}
            onChange={(e) => setExpiresOn(e.target.value)}
            aria-describedby={`${expId}-hint`}
          />
          <p id={`${expId}-hint`} className="text-xs text-muted-foreground">
            {t('cp.licenses.expiresHint')}
          </p>
        </div>
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
            {t('cp.cancel')}
          </Button>
          <Button
            type="button"
            disabled={!subscriptionId || issue.isPending}
            onClick={() =>
              issue.mutate(
                { subscriptionId, ...(expiresOn ? { expiresOn } : {}) },
                {
                  onSuccess: (r) => {
                    toast.success(t('cp.licenses.issued'));
                    onIssued(r.activationKey);
                    onOpenChange(false);
                  },
                },
              )
            }
          >
            {t('cp.licenses.issue')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function RevokeDialog({
  instanceId,
  license,
  onClose,
}: {
  instanceId: string;
  license: LicenseRecord | null;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const revoke = useRevokeLicense(instanceId);
  const [reason, setReason] = useState('');
  const reasonId = useId();
  return (
    <ConfirmDialog
      open={Boolean(license)}
      onOpenChange={(o) => (o ? undefined : onClose())}
      title={t('cp.licenses.revokeTitle')}
      description={
        <span className="flex flex-col gap-2">
          <span>{t('cp.licenses.revokeText')}</span>
          <label htmlFor={reasonId} className="text-sm font-medium text-foreground">
            {t('cp.licenses.reason')}
          </label>
          <Textarea
            id={reasonId}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            rows={2}
          />
        </span>
      }
      tone="danger"
      confirmLabel={t('cp.licenses.revoke')}
      cancelLabel={t('cp.cancel')}
      onConfirm={async () => {
        if (!license || reason.trim().length < 3) {
          toast.error(t('cp.licenses.reasonRule'));
          throw new Error('reason');
        }
        await revoke.mutateAsync({ id: license.id, reason: reason.trim() });
        toast.success(t('cp.licenses.revoked'));
        setReason('');
      }}
    />
  );
}

function ActivitySection({ instanceId }: { instanceId: string }) {
  const { t, locale } = useI18n();
  const activity = useInstanceActivity(instanceId);
  return (
    <section className="grid gap-6 lg:grid-cols-2" aria-label={t('cp.activity.title')}>
      <div className="flex flex-col gap-2">
        <h2 className="text-lg font-semibold">{t('cp.activity.heartbeats')}</h2>
        <QueryBlock
          isPending={activity.isPending}
          error={activity.error}
          onRetry={() => void activity.refetch()}
        >
          {activity.data?.heartbeats.length ? (
            <ul className="flex flex-col divide-y rounded-card border text-sm">
              {activity.data.heartbeats.slice(0, 10).map((h) => (
                <li
                  key={h.id}
                  className="flex flex-wrap items-center justify-between gap-2 px-3 py-2"
                >
                  <DateText value={h.at} locale={locale} mode="datetime" />
                  <span>
                    {t('cp.activity.users', { active: h.activeUsers, named: h.namedUsers })}
                  </span>
                  <StatusPill
                    status={
                      h.status === 'ok'
                        ? 'active'
                        : h.status === 'revoked'
                          ? 'revoked'
                          : 'suspended'
                    }
                  />
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">{t('cp.activity.noHeartbeats')}</p>
          )}
        </QueryBlock>
      </div>
      <div className="flex flex-col gap-2">
        <h2 className="text-lg font-semibold">{t('cp.activity.alertsAndActivations')}</h2>
        <QueryBlock
          isPending={activity.isPending}
          error={activity.error}
          onRetry={() => void activity.refetch()}
        >
          {activity.data && (activity.data.alerts.length || activity.data.activations.length) ? (
            <ul className="flex flex-col divide-y rounded-card border text-sm">
              {activity.data.alerts.map((a) => (
                <AlertRow key={a.id} alert={a} />
              ))}
              {activity.data.activations.map((a) => (
                <li
                  key={a.id}
                  className="flex flex-wrap items-center justify-between gap-2 px-3 py-2"
                >
                  <span>
                    {t(`cp.activity.result.${camel(a.result)}` as 'cp.activity.result.activated')}
                  </span>
                  <span className="font-mono text-xs">{shortId(a.fingerprint, 20)}</span>
                  <DateText value={a.at} locale={locale} mode="datetime" />
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">{t('cp.activity.none')}</p>
          )}
        </QueryBlock>
      </div>
      <div className="flex flex-col gap-2 lg:col-span-2">
        <h2 className="text-lg font-semibold">{t('cp.activity.updates')}</h2>
        <QueryBlock
          isPending={activity.isPending}
          error={activity.error}
          onRetry={() => void activity.refetch()}
        >
          {activity.data?.updates.length ? (
            <ul className="flex flex-col divide-y rounded-card border text-sm">
              {activity.data.updates.slice(0, 10).map((u) => (
                <li key={u.id} className="flex flex-col gap-1 px-3 py-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium">
                      {t('cp.activity.updateVersions', {
                        from: u.fromVersion ?? '—',
                        to: u.toVersion,
                      })}
                    </span>
                    <StatusPill status={camel(u.status)} />
                    <DateText value={u.at} locale={locale} mode="datetime" />
                  </div>
                  {u.error ? (
                    <p className="break-words text-xs text-muted-foreground">{u.error}</p>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">{t('cp.activity.noUpdates')}</p>
          )}
        </QueryBlock>
      </div>
    </section>
  );
}

export function AlertRow({ alert }: { alert: Alert }) {
  const { t, locale } = useI18n();
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
      <span className="font-medium text-danger">
        {t(`cp.alerts.kind.${camel(alert.kind)}` as 'cp.alerts.kind.replay')}
      </span>
      <DateText value={alert.createdAt} locale={locale} mode="datetime" />
      {alert.resolvedAt ? (
        <span className="text-xs text-muted-foreground">{t('cp.alerts.resolved')}</span>
      ) : null}
    </li>
  );
}
