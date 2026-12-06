'use client';
// A record's workflow (P2-12, 03 §8): the current state (coloured badge with text), the
// transitions the user may take now (a comment dialog when one is required), and a pending
// approval with its steps and decisions (the requester may withdraw it).
import {
  isApiError,
  useDecideApproval,
  type useRecordWorkflow,
  useTransition,
} from '@nexus/api-client';
import type { ApprovalRequestView, RecordWorkflowResponse } from '@nexus/contracts';
import { resolveText } from '@nexus/core-metadata';
import { useI18n } from '@nexus/i18n/react';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  StatusBadge,
  Textarea,
  toast,
} from '@nexus/ui';
import { useId, useState } from 'react';

export function WorkflowBar({
  entityKey,
  id,
  query,
}: {
  entityKey: string;
  id: string;
  query: ReturnType<typeof useRecordWorkflow>;
}) {
  const { t, locale } = useI18n();
  const transition = useTransition(entityKey, id);
  const decide = useDecideApproval();
  const [asking, setAsking] = useState<RecordWorkflowResponse['transitions'][number] | null>(null);
  const data = query.data;
  if (!data?.workflow) return null;
  const stateLabel = (key: string | null) => {
    const s = data.workflow!.states.find((x) => x.key === key);
    return s ? resolveText(s.label, locale) : (key ?? '—');
  };
  const state = data.workflow.states.find((s) => s.key === data.state);

  const run = (key: string, comment?: string) =>
    transition.mutate(
      { transition: key, ...(comment ? { comment } : {}) },
      {
        onSuccess: (r) => {
          setAsking(null);
          toast.success(
            r.outcome === 'pending'
              ? t('workflow.submitted')
              : t('workflow.done', { state: stateLabel(r.state) }),
          );
        },
        onError: (e) => toast.error(isApiError(e) ? e.message : t('errors.network')),
      },
    );

  return (
    <section aria-label={t('workflow.state')} className="flex flex-col gap-3 rounded-md border p-3">
      <div className="flex flex-wrap items-center gap-3">
        <span className="text-sm text-muted-foreground">{t('workflow.state')}</span>
        <StatusBadge tone={state?.color ?? 'neutral'}>{stateLabel(data.state)}</StatusBadge>
        {data.transitions.length ? (
          <div
            className="ml-auto flex flex-wrap gap-2"
            role="group"
            aria-label={t('workflow.actions')}
          >
            {data.transitions.map((tr) => {
              const label = resolveText(tr.label, locale);
              return (
                <Button
                  key={tr.key}
                  type="button"
                  size="sm"
                  data-transition={tr.key}
                  variant="outline"
                  disabled={transition.isPending}
                  onClick={() => (tr.requireComment ? setAsking(tr) : run(tr.key))}
                >
                  {tr.needsApproval ? t('workflow.requestApproval', { transition: label }) : label}
                </Button>
              );
            })}
          </div>
        ) : null}
      </div>
      {data.pending ? (
        <PendingApproval
          request={data.pending}
          onWithdraw={() => decide.mutate({ id: data.pending!.id, decision: 'cancel' })}
        />
      ) : null}
      <CommentDialog
        open={asking !== null}
        title={asking ? resolveText(asking.label, locale) : ''}
        onCancel={() => setAsking(null)}
        onConfirm={(comment) => asking && run(asking.key, comment)}
        pending={transition.isPending}
        required
      />
    </section>
  );
}

export function PendingApproval({
  request,
  onWithdraw,
}: {
  request: ApprovalRequestView;
  onWithdraw?: () => void;
}) {
  const { t, locale } = useI18n();
  return (
    <div className="flex flex-col gap-2 rounded-md bg-muted/50 p-3 text-sm">
      <p className="font-medium">
        {t('workflow.pending', { transition: resolveText(request.transitionLabel, locale) })}
      </p>
      <ol className="flex flex-col gap-1">
        {request.steps.map((s, i) => {
          const approvals = s.decisions.filter((d) => d.decision === 'approved');
          const status =
            i < request.stepIndex || (request.status === 'approved' && approvals.length)
              ? t('workflow.stepDone', {
                  names: approvals.map((d) => d.userName ?? '—').join(', '),
                })
              : i === request.stepIndex
                ? t('workflow.stepCurrent')
                : t('workflow.stepNext');
          return (
            <li key={i} className="flex flex-wrap gap-2">
              <span>{t('workflow.step', { n: i + 1, name: resolveText(s.name, locale) })}</span>
              <span className="text-muted-foreground">— {status}</span>
              {s.escalated ? (
                <StatusBadge tone="warning">{t('workflow.escalated')}</StatusBadge>
              ) : null}
            </li>
          );
        })}
      </ol>
      {request.mine && onWithdraw ? (
        <div>
          <Button type="button" size="sm" variant="outline" onClick={onWithdraw}>
            {t('workflow.withdraw')}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

export function CommentDialog({
  open,
  title,
  description,
  label,
  confirmLabel,
  onCancel,
  onConfirm,
  pending,
  required,
}: {
  open: boolean;
  title: string;
  description?: string;
  label?: string;
  confirmLabel?: string;
  onCancel: () => void;
  onConfirm: (comment: string) => void;
  pending: boolean;
  required: boolean;
}) {
  const { t } = useI18n();
  const id = useId();
  const [comment, setComment] = useState('');
  const [error, setError] = useState(false);
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onCancel()}>
      <DialogContent closeLabel={t('shell.nav.close')}>
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (required && !comment.trim()) {
              setError(true);
              return;
            }
            onConfirm(comment.trim());
            setComment('');
            setError(false);
          }}
        >
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>{description ?? t('workflow.commentRequired')}</DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-1.5">
            <label htmlFor={id} className="text-sm font-medium">
              {label ?? t('workflow.comment')}
            </label>
            <Textarea
              id={id}
              rows={3}
              maxLength={2000}
              value={comment}
              aria-invalid={error || undefined}
              aria-describedby={error ? `${id}-error` : undefined}
              onChange={(e) => setComment(e.target.value)}
            />
            {error ? (
              <p id={`${id}-error`} className="text-xs font-medium text-danger">
                {t('workflow.commentRequired')}
              </p>
            ) : null}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onCancel}>
              {t('workflow.cancel')}
            </Button>
            <Button type="submit" disabled={pending}>
              {confirmLabel ?? t('workflow.confirm')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
