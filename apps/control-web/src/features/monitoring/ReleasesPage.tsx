'use client';
// Release registry (docs/04 §5, P3-14): runtime versions with channel, changelog, pinned image
// digests, the module-manifest snapshot Studio validates against, and how many instances run
// each. Register (draft) → publish (signed with the release key) → yank if broken.
import type { Release } from '@nexus/control-contracts';
import { useI18n } from '@nexus/i18n/react';
import {
  Badge,
  Button,
  DateText,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  EmptyState,
  Input,
  NativeSelect,
  PageHeader,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Textarea,
  toast,
} from '@nexus/ui';
import { useState } from 'react';

import { useVendorPermissions } from '../auth/hooks';
import { ErrorAlert, QueryBlock } from '../console/common';
import { RegistryTokensSection } from '../instances/RegistryTokensSection';
import { Prop } from '../studio/kit';
import { useCreateRelease, useReleaseAction, useReleases } from './hooks';

export function ReleasesPage() {
  const { t, locale } = useI18n();
  const releases = useReleases();
  const action = useReleaseAction();
  const can = useVendorPermissions();
  const canWrite = can.has('cp.release.write');
  const [creating, setCreating] = useState(false);
  const [yanking, setYanking] = useState<Release | null>(null);
  const [reason, setReason] = useState('');
  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-4">
      <PageHeader
        title={t('cp.releases.title')}
        description={t('cp.releases.description')}
        actions={
          canWrite ? (
            <Button size="sm" onClick={() => setCreating(true)}>
              {t('cp.releases.new')}
            </Button>
          ) : null
        }
      />
      <ErrorAlert error={action.error} />
      <QueryBlock
        isPending={releases.isPending}
        error={releases.error}
        onRetry={() => void releases.refetch()}
      >
        {releases.data?.length === 0 ? (
          <EmptyState title={t('cp.releases.empty')} description={t('cp.releases.emptyHint')} />
        ) : (
          <div className="relative overflow-x-auto rounded-card border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead scope="col">{t('cp.releases.version')}</TableHead>
                  <TableHead scope="col">{t('cp.releases.status')}</TableHead>
                  <TableHead scope="col" className="hidden md:table-cell">
                    {t('cp.releases.changelog')}
                  </TableHead>
                  <TableHead scope="col">{t('cp.releases.instances')}</TableHead>
                  <TableHead scope="col">
                    <span className="sr-only">{t('cp.actions')}</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {releases.data?.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell>
                      <span className="font-mono font-medium">{r.version}</span>
                      <span className="block text-xs text-muted-foreground">
                        {t(`cp.releases.channels.${r.channel}`)} ·{' '}
                        {t('cp.releases.modulesN', { n: r.modules.length })} ·{' '}
                        <span className="font-mono" title={r.manifestHash}>
                          {r.manifestHash.slice(0, 10)}
                        </span>
                      </span>
                    </TableCell>
                    <TableCell>
                      <Badge
                        variant={
                          r.status === 'published'
                            ? 'secondary'
                            : r.status === 'yanked'
                              ? 'destructive'
                              : 'outline'
                        }
                      >
                        {t(`cp.releases.statuses.${r.status}`)}
                      </Badge>
                      {r.releasedAt ? (
                        <span className="block text-xs text-muted-foreground">
                          <DateText value={r.releasedAt} locale={locale} mode="date" />
                        </span>
                      ) : null}
                      {r.yankedReason ? (
                        <span className="block text-xs text-muted-foreground">
                          {r.yankedReason}
                        </span>
                      ) : null}
                    </TableCell>
                    <TableCell className="hidden max-w-md truncate md:table-cell">
                      {r.changelog}
                    </TableCell>
                    <TableCell>{r.instances}</TableCell>
                    <TableCell className="text-end">
                      {canWrite && r.status === 'draft' ? (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={action.isPending}
                          onClick={() =>
                            action.mutate(
                              { id: r.id, action: 'publish' },
                              {
                                onSuccess: () =>
                                  toast.success(t('cp.releases.published', { version: r.version })),
                              },
                            )
                          }
                        >
                          {t('cp.releases.publish', { version: r.version })}
                        </Button>
                      ) : null}
                      {canWrite && r.status === 'published' ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => {
                            setReason('');
                            setYanking(r);
                          }}
                        >
                          {t('cp.releases.yank', { version: r.version })}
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
      <RegistryTokensSection instanceId={null} />
      <NewReleaseDialog open={creating} onOpenChange={setCreating} />
      <Dialog open={yanking !== null} onOpenChange={(o) => !o && setYanking(null)}>
        <DialogContent closeLabel={t('cp.cancel')}>
          <DialogHeader>
            <DialogTitle>
              {t('cp.releases.yankTitle', { version: yanking?.version ?? '' })}
            </DialogTitle>
            <DialogDescription>{t('cp.releases.yankText')}</DialogDescription>
          </DialogHeader>
          <Prop label={t('cp.releases.reason')}>
            {(id) => <Input id={id} value={reason} onChange={(e) => setReason(e.target.value)} />}
          </Prop>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setYanking(null)}>
              {t('cp.cancel')}
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={reason.trim().length < 3 || action.isPending}
              onClick={() =>
                yanking &&
                action.mutate(
                  { id: yanking.id, action: 'yank', reason: reason.trim() },
                  { onSuccess: () => setYanking(null) },
                )
              }
            >
              {t('cp.releases.yankConfirm')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function NewReleaseDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const { t } = useI18n();
  const create = useCreateRelease();
  const [version, setVersion] = useState('');
  const [channel, setChannel] = useState<'stable' | 'beta'>('stable');
  const [changelog, setChangelog] = useState('');
  const [digests, setDigests] = useState('');
  const [error, setError] = useState<string | null>(null);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent closeLabel={t('cp.cancel')}>
        <DialogHeader>
          <DialogTitle>{t('cp.releases.new')}</DialogTitle>
          <DialogDescription>{t('cp.releases.newHint')}</DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (!/^\d+\.\d+\.\d+$/.test(version)) return setError(t('cp.releases.versionRule'));
            if (!changelog.trim()) return setError(t('cp.releases.changelogRule'));
            const imageDigests: Record<string, string> = {};
            for (const line of digests
              .split('\n')
              .map((l) => l.trim())
              .filter(Boolean)) {
              const [name, digest] = line.split(/\s*=\s*/);
              if (!name || !digest || !/^sha256:[a-f0-9]{64}$/.test(digest))
                return setError(t('cp.releases.digestRule'));
              imageDigests[name] = digest;
            }
            setError(null);
            create.mutate(
              { version, channel, changelog: changelog.trim(), imageDigests },
              {
                onSuccess: () => {
                  toast.success(t('cp.releases.created', { version }));
                  onOpenChange(false);
                  setVersion('');
                  setChangelog('');
                  setDigests('');
                },
              },
            );
          }}
        >
          <Prop label={t('cp.releases.version')}>
            {(id) => (
              <Input
                id={id}
                className="font-mono"
                placeholder="1.2.0"
                value={version}
                onChange={(e) => setVersion(e.target.value.trim())}
              />
            )}
          </Prop>
          <Prop label={t('cp.releases.channel')}>
            {(id) => (
              <NativeSelect
                id={id}
                value={channel}
                onChange={(e) => setChannel(e.target.value as 'stable' | 'beta')}
              >
                <option value="stable">{t('cp.releases.channels.stable')}</option>
                <option value="beta">{t('cp.releases.channels.beta')}</option>
              </NativeSelect>
            )}
          </Prop>
          <Prop label={t('cp.releases.changelog')}>
            {(id) => (
              <Textarea
                id={id}
                rows={4}
                value={changelog}
                onChange={(e) => setChangelog(e.target.value)}
              />
            )}
          </Prop>
          <Prop label={t('cp.releases.digests')} hint={t('cp.releases.digestsHint')}>
            {(id) => (
              <Textarea
                id={id}
                rows={3}
                className="font-mono text-xs"
                value={digests}
                onChange={(e) => setDigests(e.target.value)}
              />
            )}
          </Prop>
          {error ? (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          ) : null}
          <ErrorAlert error={create.error} />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              {t('cp.cancel')}
            </Button>
            <Button type="submit" disabled={create.isPending}>
              {t('cp.releases.register')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
