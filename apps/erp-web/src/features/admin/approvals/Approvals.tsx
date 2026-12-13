'use client';
// Access approvals (09 §2.7, wireframe §2.9): high-risk access changes wait here for a second
// administrator — what changes, who asked, which permissions are high-risk — with Approve,
// Reject (with a reason) and, for your own requests, Withdraw. The setting that turns
// second-admin approval on lives here too.
import {
  useCan,
  useDecideChange,
  useRbacChanges,
  useRbacSettings,
  useSetRbacSettings,
} from '@nexus/api-client';
import {
  RBAC_CHANGE_STATUSES,
  type RbacChange,
  type RbacChangeKind,
  type RbacChangeStatus,
} from '@nexus/contracts';
import { formatNumber, type MessageKey } from '@nexus/i18n';
import { useI18n } from '@nexus/i18n/react';
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Checkbox,
  DateText,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  EmptyState,
  Input,
  PageHeader,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  StatusBadge,
  toast,
} from '@nexus/ui';
import Link from 'next/link';
import { useId, useState } from 'react';
import { z } from 'zod';

import { Field, useZodForm } from '../../../lib/form';
import { announceWrite, ErrorAlert, QueryState, SCOPE_KEYS, useLabel } from '../common';

const KIND_KEYS: Record<RbacChangeKind, MessageKey> = {
  role_permissions: 'admin.approvals.kind.rolePermissions',
  role_import: 'admin.approvals.kind.roleImport',
  role_assignment: 'admin.approvals.kind.roleAssignment',
  override: 'admin.approvals.kind.override',
  delegation: 'admin.approvals.kind.delegation',
  setting: 'admin.approvals.kind.setting',
};

const STATUS_KEYS: Record<RbacChangeStatus, MessageKey> = {
  pending: 'admin.approvals.status.pending',
  applied: 'admin.approvals.status.applied',
  rejected: 'admin.approvals.status.rejected',
  cancelled: 'admin.approvals.status.cancelled',
  stale: 'admin.approvals.status.stale',
};

const STATUS_TONE = {
  pending: 'warning',
  applied: 'success',
  rejected: 'danger',
  cancelled: 'neutral',
  stale: 'neutral',
} as const;

export function Approvals() {
  const { t } = useI18n();
  const [status, setStatus] = useState<RbacChangeStatus | 'all'>('pending');
  const changes = useRbacChanges(status === 'all' ? undefined : status);
  const filterId = useId();

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4">
      <PageHeader
        title={t('admin.approvals.title')}
        description={t('admin.approvals.description')}
      />
      <SettingCard />
      <div className="flex max-w-xs flex-col gap-1.5">
        <span id={filterId} className="text-sm font-medium">
          {t('admin.approvals.show')}
        </span>
        <Select value={status} onValueChange={(v) => setStatus(v as RbacChangeStatus | 'all')}>
          <SelectTrigger aria-labelledby={filterId}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {RBAC_CHANGE_STATUSES.map((s) => (
              <SelectItem key={s} value={s}>
                {t(STATUS_KEYS[s])}
              </SelectItem>
            ))}
            <SelectItem value="all">{t('admin.approvals.status.all')}</SelectItem>
          </SelectContent>
        </Select>
      </div>
      <QueryState
        isPending={changes.isPending}
        error={changes.error}
        onRetry={() => void changes.refetch()}
      >
        {changes.data?.items.length ? (
          <ul className="flex flex-col gap-3" aria-label={t('admin.approvals.list')}>
            {changes.data.items.map((c) => (
              <li key={c.id}>
                <ChangeCard change={c} />
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState
            title={
              status === 'pending' ? t('admin.approvals.nonePending') : t('admin.approvals.none')
            }
            headingLevel={2}
          />
        )}
      </QueryState>
    </div>
  );
}

function SettingCard() {
  const { t, locale } = useI18n();
  const settings = useRbacSettings();
  const save = useSetRbacSettings();
  const canChange = useCan('core.settings.update');
  const on = settings.data?.highRiskApproval ?? false;
  const settingId = useId();
  return (
    <Card>
      <CardContent className="flex flex-col gap-2 pt-4">
        <ErrorAlert error={save.error} />
        <div className="flex items-start gap-3 text-sm">
          <Checkbox
            id={settingId}
            aria-describedby={`${settingId}-hint`}
            className="mt-0.5"
            checked={on}
            disabled={!canChange || settings.isPending || save.isPending}
            onCheckedChange={(next) =>
              save.mutate(next === true, { onSuccess: (res) => announceWrite(res, t) })
            }
          />
          <span className="flex flex-col gap-0.5">
            <label htmlFor={settingId} className="font-medium">
              {t('admin.approvals.setting')}
            </label>
            <span id={`${settingId}-hint`} className="text-muted-foreground">
              {t('admin.approvals.settingHint', {
                count: formatNumber(settings.data?.approvers ?? 0, { locale }),
              })}
            </span>
          </span>
        </div>
      </CardContent>
    </Card>
  );
}

function ChangeCard({ change }: { change: RbacChange }) {
  const { t, locale } = useI18n();
  const label = useLabel();
  const canApprove = useCan('core.rbac.approve');
  const decide = useDecideChange();
  const [rejecting, setRejecting] = useState(false);
  const pending = change.status === 'pending';
  // A decided change leaves the "waiting" list, unmounting this card before per-call
  // callbacks would run — so the toast follows the promise instead.
  const decided = (vars: Parameters<typeof decide.mutateAsync>[0], message: string) =>
    decide.mutateAsync(vars).then(
      () => toast.success(message),
      () => undefined, // shown inline by ErrorAlert
    );
  const target = change.role ? label(change.role.name) : change.user ? change.user.fullName : null;

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2">
        <CardTitle className="flex flex-col gap-1">
          <h2 className="text-base font-semibold">
            {t(KIND_KEYS[change.kind])}
            {target ? `: ${target}` : ''}
          </h2>
          <span className="text-xs font-normal text-muted-foreground">
            {t('admin.approvals.requested', { name: change.requestedBy.fullName })}{' '}
            <DateText value={change.requestedAt} locale={locale} mode="relative" />
            {change.company ? ` · ${change.company.name}` : ''}
          </span>
        </CardTitle>
        <StatusBadge tone={STATUS_TONE[change.status]}>{t(STATUS_KEYS[change.status])}</StatusBadge>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <ErrorAlert error={decide.error} />
        {change.setting ? (
          <p className="text-sm">
            {change.setting.highRiskApproval
              ? t('admin.approvals.settingOn')
              : t('admin.approvals.settingOff')}
          </p>
        ) : null}
        {change.changes.length ? (
          <ul className="flex flex-col gap-1 text-sm">
            {change.changes.map((k) => {
              const high = change.highRiskKeys.includes(k.key);
              return (
                <li key={k.key} className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-xs">{k.key}</span>
                  <span className="text-muted-foreground">
                    {k.before ? t(SCOPE_KEYS[k.before.scope]) : t('admin.compare.notGranted')} →{' '}
                    {k.after ? t(SCOPE_KEYS[k.after.scope]) : t('admin.import.removed')}
                  </span>
                  {high ? (
                    <StatusBadge tone="danger">{t('admin.roles.highRisk')}</StatusBadge>
                  ) : null}
                </li>
              );
            })}
          </ul>
        ) : null}
        {change.decidedBy ? (
          <p className="text-xs text-muted-foreground">
            {t('admin.approvals.decided', { name: change.decidedBy.fullName })}
            {change.decidedAt ? (
              <>
                {' '}
                <DateText value={change.decidedAt} locale={locale} mode="relative" />
              </>
            ) : null}
            {change.note ? ` — “${change.note}”` : ''}
          </p>
        ) : null}
        {change.role && change.kind !== 'role_import' ? (
          <Link
            href={`/admin/roles/${change.role.id}`}
            className="w-fit rounded-control text-sm text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
          >
            {t('admin.approvals.openRole')}
          </Link>
        ) : null}
        {pending ? (
          <div className="flex flex-wrap gap-2">
            {change.mine ? (
              <>
                <p className="text-sm text-muted-foreground">{t('admin.approvals.yours')}</p>
                <Button
                  variant="outline"
                  disabled={decide.isPending}
                  onClick={() =>
                    void decided(
                      { id: change.id, decision: 'cancel' },
                      t('admin.approvals.withdrawn'),
                    )
                  }
                >
                  {t('admin.approvals.withdraw')}
                </Button>
              </>
            ) : canApprove ? (
              <>
                <Button
                  disabled={decide.isPending}
                  onClick={() =>
                    void decided(
                      { id: change.id, decision: 'approve' },
                      t('admin.approvals.approved'),
                    )
                  }
                >
                  {t('admin.approvals.approve')}
                </Button>
                <Button
                  variant="outline"
                  disabled={decide.isPending}
                  onClick={() => setRejecting(true)}
                >
                  {t('admin.approvals.reject')}
                </Button>
              </>
            ) : (
              <p className="text-sm text-muted-foreground">{t('admin.approvals.cantDecide')}</p>
            )}
          </div>
        ) : null}
      </CardContent>
      {rejecting ? (
        <RejectDialog
          onClose={() => setRejecting(false)}
          onReject={(note) =>
            void decided({ id: change.id, decision: 'reject', note }, t('admin.approvals.rejected'))
          }
          busy={decide.isPending}
        />
      ) : null}
    </Card>
  );
}

const RejectSchema = z.object({
  note: z.string().trim().min(1, 'admin.approvals.reasonRequired').max(500, 'form.invalid'),
});

function RejectDialog({
  onClose,
  onReject,
  busy,
}: {
  onClose: () => void;
  onReject: (note: string) => void;
  busy: boolean;
}) {
  const { t } = useI18n();
  const form = useZodForm(RejectSchema, { defaultValues: { note: '' } });
  const submit = form.handleSubmit((v) => onReject(v.note));
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent closeLabel={t('shell.nav.close')} className="max-w-md">
        <DialogHeader>
          <DialogTitle>{t('admin.approvals.rejectTitle')}</DialogTitle>
          <DialogDescription>{t('admin.approvals.rejectBody')}</DialogDescription>
        </DialogHeader>
        <form noValidate onSubmit={(e) => void submit(e)} className="flex flex-col gap-4">
          <Field form={form} name="note" label={t('admin.approvals.reason')}>
            {(f) => <Input {...f} />}
          </Field>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              {t('security.cancel')}
            </Button>
            <Button type="submit" disabled={busy}>
              {t('admin.approvals.reject')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
