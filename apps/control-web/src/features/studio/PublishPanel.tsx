'use client';
// Studio · Diff & Publish (04 §3.1 (16), §4, P3-12): what changed since the last package, the
// validation report (errors block, warnings allowed), publish notes, the package history with
// install status, and rollback (republish an older version).
import type { StudioContext } from '@nexus/control-contracts';
import { useI18n } from '@nexus/i18n/react';
import {
  Badge,
  Button,
  ConfirmDialog,
  DateText,
  EmptyState,
  InlineAlert,
  StatusBadge,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Textarea,
  toast,
} from '@nexus/ui';
import { useId, useState } from 'react';

import { ErrorAlert, QueryBlock } from '../console/common';
import { useDiff, usePackages, usePublish, useRollback } from './hooks';
import { describeOp, type Op } from './ops';

export function IssueList({ ctx }: { ctx: StudioContext }) {
  const { t } = useI18n();
  if (!ctx.issues.length) return <InlineAlert tone="success">{t('cp.studio.valid')}</InlineAlert>;
  const errors = ctx.issues.filter((i) => i.level === 'error');
  const ops = ctx.draft.operations as Op[];
  return (
    <InlineAlert tone={errors.length ? 'danger' : 'warning'}>
      <p className="font-medium">
        {errors.length
          ? t('cp.studio.errors', { count: errors.length })
          : t('cp.studio.warnings', { count: ctx.issues.length })}
      </p>
      <ul className="mt-1 list-disc ps-5 text-sm">
        {ctx.issues.slice(0, 20).map((i, n) => (
          <li key={`${i.path}-${n}`}>
            {i.op !== undefined ? (
              <span className="font-mono text-xs">{describeOp(ops[i.op])}: </span>
            ) : null}
            {i.message}
          </li>
        ))}
      </ul>
    </InlineAlert>
  );
}

export function PublishPanel({
  ctx,
  instanceId,
  canPublish,
}: {
  ctx: StudioContext;
  instanceId: string;
  canPublish: boolean;
}) {
  const { t, locale } = useI18n();
  const diff = useDiff(instanceId);
  const packages = usePackages(instanceId);
  const publish = usePublish(instanceId);
  const rollback = useRollback(instanceId);
  const [notes, setNotes] = useState('');
  const [rollbackTo, setRollbackTo] = useState<number | null>(null);
  const notesId = useId();
  const blocked = ctx.issues.some((i) => i.level === 'error');
  const nothing =
    diff.data && diff.data.added === 0 && diff.data.removed === 0 && ctx.published !== null;
  return (
    <div className="flex flex-col gap-6">
      <section aria-labelledby="diff-heading" className="flex flex-col gap-3">
        <h2 id="diff-heading" className="text-base font-semibold">
          {ctx.published
            ? t('cp.studio.changesSince', { version: ctx.published.version })
            : t('cp.studio.firstPackage')}
        </h2>
        <QueryBlock
          isPending={diff.isPending}
          error={diff.error}
          onRetry={() => void diff.refetch()}
        >
          {diff.data?.lines.length ? (
            <ul className="flex flex-col divide-y rounded-card border text-sm" data-testid="diff">
              {diff.data.lines.map((l, i) => (
                <li key={i} className="flex items-center gap-3 px-3 py-2">
                  <Badge variant={l.kind === 'added' ? 'default' : 'outline'}>
                    {t(`cp.studio.diff.${l.kind}`)}
                  </Badge>
                  <span className="font-mono text-xs">
                    {l.op} {l.target}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">{t('cp.studio.noChanges')}</p>
          )}
        </QueryBlock>
        <IssueList ctx={ctx} />
        {canPublish ? (
          <div className="flex flex-col gap-2">
            <label htmlFor={notesId} className="text-sm font-medium">
              {t('cp.studio.notes')}
            </label>
            <Textarea
              id={notesId}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              rows={2}
              placeholder={t('cp.studio.notesHint')}
            />
            <ErrorAlert error={publish.error} />
            <div>
              <Button
                disabled={blocked || Boolean(nothing) || publish.isPending}
                onClick={() =>
                  publish.mutate(notes.trim(), {
                    onSuccess: (p) => {
                      toast.success(t('cp.studio.published', { version: p.version }));
                      setNotes('');
                    },
                  })
                }
              >
                {publish.isPending ? t('cp.studio.publishing') : t('cp.studio.publish')}
              </Button>
              {blocked ? (
                <p className="mt-1 text-sm text-danger">{t('cp.studio.fixFirst')}</p>
              ) : null}
            </div>
          </div>
        ) : null}
      </section>

      <section aria-labelledby="packages-heading" className="flex flex-col gap-3">
        <h2 id="packages-heading" className="text-base font-semibold">
          {t('cp.studio.packages')}
        </h2>
        <ErrorAlert error={rollback.error} />
        <QueryBlock
          isPending={packages.isPending}
          error={packages.error}
          onRetry={() => void packages.refetch()}
        >
          {packages.data?.length === 0 ? (
            <EmptyState
              title={t('cp.studio.noPackages')}
              description={t('cp.studio.noPackagesHint')}
            />
          ) : (
            <div className="relative overflow-x-auto rounded-card border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead scope="col">{t('cp.studio.version')}</TableHead>
                    <TableHead scope="col" className="hidden md:table-cell">
                      {t('cp.studio.notes')}
                    </TableHead>
                    <TableHead scope="col" className="hidden md:table-cell">
                      {t('cp.studio.publishedAt')}
                    </TableHead>
                    <TableHead scope="col">{t('cp.clients.status')}</TableHead>
                    <TableHead scope="col">
                      <span className="sr-only">{t('cp.actions')}</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {packages.data?.map((p) => (
                    <TableRow key={p.id}>
                      <TableCell className="font-medium tabular-nums">v{p.version}</TableCell>
                      <TableCell className="hidden max-w-72 text-sm md:table-cell">
                        {p.notes ?? '—'}
                        {p.report && typeof p.report['error'] === 'string' ? (
                          <div className="text-xs text-danger">{p.report['error']}</div>
                        ) : null}
                      </TableCell>
                      <TableCell className="hidden md:table-cell">
                        <DateText value={p.publishedAt} locale={locale} mode="datetime" />
                      </TableCell>
                      <TableCell>
                        <StatusBadge
                          tone={
                            p.status === 'applied'
                              ? 'success'
                              : p.status === 'failed'
                                ? 'danger'
                                : 'info'
                          }
                        >
                          {t(`cp.studio.pkgStatus.${p.status}`)}
                        </StatusBadge>
                      </TableCell>
                      <TableCell className="text-end">
                        {canPublish && p.version !== packages.data?.[0]?.version ? (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => setRollbackTo(p.version)}
                          >
                            {t('cp.studio.rollback')}
                          </Button>
                        ) : null}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </QueryBlock>
      </section>
      <ConfirmDialog
        open={rollbackTo !== null}
        onOpenChange={(o) => (o ? undefined : setRollbackTo(null))}
        title={t('cp.studio.rollbackTitle', { version: rollbackTo ?? 0 })}
        description={t('cp.studio.rollbackText')}
        confirmLabel={t('cp.studio.rollback')}
        cancelLabel={t('cp.cancel')}
        onConfirm={async () => {
          const p = await rollback.mutateAsync(rollbackTo!);
          toast.success(t('cp.studio.published', { version: p.version }));
        }}
      />
    </div>
  );
}
