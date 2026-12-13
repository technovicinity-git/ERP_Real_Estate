'use client';
// Registry access (docs/10 §6, P9-04): an instance's pull tokens (instance page) or the CI
// publisher tokens (releases page). A new token is shown once with the `docker login` line;
// only its hash is kept. Revoking one stops image pulls with it at once.
import type { RegistryToken } from '@nexus/control-contracts';
import { useI18n } from '@nexus/i18n/react';
import { KeyIcon } from '@nexus/icons';
import {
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

import { useVendorPermissions } from '../auth/hooks';
import { ErrorAlert, QueryBlock, StatusPill } from '../console/common';
import { useIssueRegistryToken, useRegistryTokens, useRevokeRegistryToken } from '../console/hooks';

interface Issued {
  token: string;
  username: string;
}

/** `instanceId` null = the publisher tokens CI pushes releases with. */
export function RegistryTokensSection({ instanceId }: { instanceId: string | null }) {
  const { t, locale } = useI18n();
  const can = useVendorPermissions();
  const canRead = instanceId ? can.has('cp.instance.read') : can.has('cp.release.write');
  const canWrite = instanceId ? can.has('cp.instance.write') : can.has('cp.release.write');
  const list = useRegistryTokens(instanceId, canRead);
  const [issuing, setIssuing] = useState(false);
  const [issued, setIssued] = useState<Issued | null>(null);
  const [revoking, setRevoking] = useState<RegistryToken | null>(null);
  const headingId = useId();
  if (!canRead) return null;
  return (
    <section className="flex flex-col gap-3" aria-labelledby={headingId}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 id={headingId} className="text-lg font-semibold">
            {t(instanceId ? 'cp.registry.title' : 'cp.registry.publisherTitle')}
          </h2>
          <p className="text-sm text-muted-foreground">
            {t(instanceId ? 'cp.registry.hint' : 'cp.registry.publisherHint')}
          </p>
        </div>
        {canWrite ? (
          <Button variant="outline" onClick={() => setIssuing(true)}>
            <KeyIcon size={16} />
            {t('cp.registry.issue')}
          </Button>
        ) : null}
      </div>
      {issued ? <TokenNotice issued={issued} onDone={() => setIssued(null)} /> : null}
      <QueryBlock isPending={list.isPending} error={list.error} onRetry={() => void list.refetch()}>
        {list.data?.length === 0 ? (
          <EmptyState title={t('cp.registry.empty')} description={t('cp.registry.emptyHint')} />
        ) : (
          <div className="rounded-card border">
            <Table scrollLabel={t('cp.registry.list')}>
              <TableHeader>
                <TableRow>
                  <TableHead scope="col">{t('cp.registry.label')}</TableHead>
                  <TableHead scope="col">{t('cp.clients.status')}</TableHead>
                  <TableHead scope="col">{t('cp.registry.created')}</TableHead>
                  <TableHead scope="col">{t('cp.registry.lastUsed')}</TableHead>
                  <TableHead scope="col">
                    <span className="sr-only">{t('cp.actions')}</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {list.data?.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell>
                      <div className="font-medium">{r.label}</div>
                      <div className="font-mono text-xs text-muted-foreground">{r.prefix}…</div>
                    </TableCell>
                    <TableCell>
                      <StatusPill status={r.revokedAt ? 'revoked' : 'active'} />
                      {r.revokeReason ? (
                        <div className="text-xs text-muted-foreground">{r.revokeReason}</div>
                      ) : null}
                    </TableCell>
                    <TableCell>
                      <DateText value={r.createdAt} locale={locale} />
                    </TableCell>
                    <TableCell>
                      {r.lastUsedAt ? (
                        <DateText value={r.lastUsedAt} locale={locale} mode="relative" />
                      ) : (
                        t('cp.instances.never')
                      )}
                    </TableCell>
                    <TableCell className="text-right">
                      {canWrite && !r.revokedAt ? (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="text-danger"
                          onClick={() => setRevoking(r)}
                        >
                          {t('cp.registry.revoke')}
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
      <IssueTokenDialog
        instanceId={instanceId}
        open={issuing}
        onOpenChange={setIssuing}
        onIssued={setIssued}
      />
      <RevokeTokenDialog
        instanceId={instanceId}
        token={revoking}
        onClose={() => setRevoking(null)}
      />
    </section>
  );
}

/** The token, once, with the user name and the `docker login` line. */
function TokenNotice({ issued, onDone }: { issued: Issued; onDone: () => void }) {
  const { t } = useI18n();
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(issued.token);
      toast.success(t('cp.registry.copied'));
    } catch {
      // Clipboard blocked: the token stays visible.
    }
  };
  return (
    <InlineAlert tone="warning">
      <div className="flex flex-col gap-2">
        <span>{t('cp.registry.once')}</span>
        <dl className="grid gap-1 text-sm sm:grid-cols-[auto_1fr] sm:gap-x-3">
          <dt className="text-muted-foreground">{t('cp.registry.username')}</dt>
          <dd className="font-mono break-all">{issued.username}</dd>
          <dt className="text-muted-foreground">{t('cp.registry.token')}</dt>
          <dd>
            <code
              data-testid="registry-token"
              className="rounded-control bg-background px-2 py-1 font-mono text-sm break-all select-all"
            >
              {issued.token}
            </code>
          </dd>
        </dl>
        <p className="text-xs text-muted-foreground">{t('cp.registry.useHint')}</p>
        <div className="flex gap-2">
          <Button type="button" size="sm" variant="outline" onClick={() => void copy()}>
            {t('cp.registry.copy')}
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={onDone}>
            {t('cp.licenses.keySaved')}
          </Button>
        </div>
      </div>
    </InlineAlert>
  );
}

function IssueTokenDialog({
  instanceId,
  open,
  onOpenChange,
  onIssued,
}: {
  instanceId: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onIssued: (issued: Issued) => void;
}) {
  const { t } = useI18n();
  const issue = useIssueRegistryToken(instanceId);
  const [label, setLabel] = useState('');
  const labelId = useId();
  const submit = () =>
    issue.mutate(label.trim(), {
      onSuccess: (r) => {
        toast.success(t('cp.registry.issued'));
        onIssued({ token: r.token, username: r.username });
        setLabel('');
        onOpenChange(false);
      },
    });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent closeLabel={t('cp.cancel')}>
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (label.trim()) submit();
          }}
        >
          <DialogHeader>
            <DialogTitle>{t('cp.registry.issue')}</DialogTitle>
            <DialogDescription>{t('cp.registry.issueHint')}</DialogDescription>
          </DialogHeader>
          <ErrorAlert error={issue.error} />
          <div className="flex flex-col gap-1.5">
            <label htmlFor={labelId} className="text-sm font-medium">
              {t('cp.registry.label')}
            </label>
            <Input
              id={labelId}
              value={label}
              maxLength={100}
              placeholder={t('cp.registry.labelPlaceholder')}
              onChange={(e) => setLabel(e.target.value)}
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              {t('cp.cancel')}
            </Button>
            <Button type="submit" disabled={!label.trim() || issue.isPending}>
              {t('cp.registry.issue')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function RevokeTokenDialog({
  instanceId,
  token,
  onClose,
}: {
  instanceId: string | null;
  token: RegistryToken | null;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const revoke = useRevokeRegistryToken(instanceId);
  const [reason, setReason] = useState('');
  const reasonId = useId();
  return (
    <ConfirmDialog
      open={Boolean(token)}
      onOpenChange={(o) => (o ? undefined : onClose())}
      title={t('cp.registry.revokeTitle')}
      description={
        <span className="flex flex-col gap-2">
          <span>{t('cp.registry.revokeText')}</span>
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
      confirmLabel={t('cp.registry.revoke')}
      cancelLabel={t('cp.cancel')}
      onConfirm={async () => {
        if (!token || reason.trim().length < 3) {
          toast.error(t('cp.licenses.reasonRule'));
          throw new Error('reason');
        }
        await revoke.mutateAsync({ id: token.id, reason: reason.trim() });
        toast.success(t('cp.registry.revoked'));
        setReason('');
      }}
    />
  );
}
