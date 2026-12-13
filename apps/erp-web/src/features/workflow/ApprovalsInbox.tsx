'use client';
// Approval inbox (P2-12, 07 §4.4 `/approvals`): what waits for my decision (oldest deadline
// first, overdue marked), my own requests, what I decided. Approve with an optional note;
// reject with a reason. Each item links to its record.
import { isApiError, useApprovals, useDecideApproval } from '@nexus/api-client';
import type { ApprovalRequestView } from '@nexus/contracts';
import { resolveText } from '@nexus/core-metadata';
import { useI18n } from '@nexus/i18n/react';
import {
  Button,
  Card,
  CardContent,
  DateText,
  EmptyState,
  MoneyText,
  PageHeader,
  StatusBadge,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  toast,
} from '@nexus/ui';
import Link from 'next/link';
import { useState } from 'react';

import { QueryState } from '../admin/common';
import { entityHref } from '../metadata/EntityListPage';
import { CommentDialog, PendingApproval } from './WorkflowBar';

const TONE = {
  pending: 'info',
  approved: 'success',
  rejected: 'danger',
  cancelled: 'neutral',
} as const;

export function ApprovalsInbox() {
  const { t } = useI18n();
  return (
    <div className="flex flex-col gap-4">
      <PageHeader title={t('approvals.title')} description={t('approvals.description')} />
      <Tabs defaultValue="pending">
        <TabsList>
          <TabsTrigger value="pending">{t('approvals.tabs.pending')}</TabsTrigger>
          <TabsTrigger value="mine">{t('approvals.tabs.mine')}</TabsTrigger>
          <TabsTrigger value="decided">{t('approvals.tabs.decided')}</TabsTrigger>
        </TabsList>
        {(['pending', 'mine', 'decided'] as const).map((status) => (
          <TabsContent key={status} value={status} className="mt-4">
            <ApprovalList status={status} />
          </TabsContent>
        ))}
      </Tabs>
    </div>
  );
}

function ApprovalList({ status }: { status: 'pending' | 'mine' | 'decided' }) {
  const { t } = useI18n();
  const list = useApprovals(status);
  return (
    <QueryState isPending={list.isPending} error={list.error} onRetry={() => void list.refetch()}>
      {list.data && !list.data.items.length ? (
        <EmptyState
          title={status === 'pending' ? t('approvals.empty.pending') : t('approvals.empty.other')}
        />
      ) : null}
      <ul className="flex flex-col gap-3">
        {list.data?.items.map((item) => (
          <li key={item.id}>
            <ApprovalCard item={item} />
          </li>
        ))}
      </ul>
    </QueryState>
  );
}

function ApprovalCard({ item }: { item: ApprovalRequestView }) {
  const { t, locale } = useI18n();
  const decide = useDecideApproval();
  const [dialog, setDialog] = useState<'approve' | 'reject' | null>(null);
  const overdue = item.overdue;
  const run = (decision: 'approve' | 'reject', comment: string) =>
    decide.mutate(
      { id: item.id, decision, ...(comment ? { comment } : {}) },
      {
        onSuccess: () => {
          setDialog(null);
          toast.success(decision === 'approve' ? t('approvals.approved') : t('approvals.rejected'));
        },
        onError: (e) => toast.error(isApiError(e) ? e.message : t('errors.network')),
      },
    );
  const title = `${resolveText(item.entityLabel, locale)}: ${item.title ?? item.recordId.slice(0, 8)}`;
  return (
    <Card>
      <CardContent className="flex flex-col gap-3 pt-6">
        <div className="flex flex-wrap items-start gap-3">
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <h2 className="font-semibold">
              <Link
                href={entityHref(item.entity, item.recordId)}
                className="underline-offset-4 hover:underline"
              >
                {title}
              </Link>
            </h2>
            <p className="text-sm text-muted-foreground">
              {resolveText(item.transitionLabel, locale)} ·{' '}
              {t('approvals.requestedBy', { name: item.requesterName ?? '—' })} ·{' '}
              <DateText value={item.requestedAt} locale={locale} mode="relative" />
            </p>
            {item.comment ? <p className="text-sm">“{item.comment}”</p> : null}
          </div>
          <div className="flex flex-col items-end gap-1">
            {item.amount ? (
              <MoneyText amount={item.amount} locale={locale} className="font-semibold" />
            ) : null}
            <StatusBadge tone={TONE[item.status]}>
              {t(`approvals.status.${item.status}`)}
            </StatusBadge>
            {overdue ? <StatusBadge tone="danger">{t('approvals.overdue')}</StatusBadge> : null}
            {item.dueAt && item.status === 'pending' ? (
              <span className="text-xs text-muted-foreground">
                {t('approvals.due')}:{' '}
                <DateText value={item.dueAt} locale={locale} mode="datetime" />
              </span>
            ) : null}
          </div>
        </div>
        <PendingApproval request={item} />
        {item.canDecide ? (
          <div className="flex gap-2">
            <Button type="button" onClick={() => setDialog('approve')} disabled={decide.isPending}>
              {t('approvals.approve')}
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => setDialog('reject')}
              disabled={decide.isPending}
            >
              {t('approvals.reject')}
            </Button>
          </div>
        ) : null}
        <CommentDialog
          open={dialog !== null}
          title={dialog === 'reject' ? t('approvals.reject') : t('approvals.approve')}
          description={title}
          label={dialog === 'reject' ? t('approvals.rejectReason') : t('approvals.approveNote')}
          confirmLabel={dialog === 'reject' ? t('approvals.reject') : t('approvals.approve')}
          required={dialog === 'reject'}
          pending={decide.isPending}
          onCancel={() => setDialog(null)}
          onConfirm={(comment) => dialog && run(dialog, comment)}
        />
      </CardContent>
    </Card>
  );
}
