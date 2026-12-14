'use client';
// One client (04 §1–2, P3-02): profile, instances (production / staging / training), and
// subscriptions with their feature selection.
import { INSTANCE_ENVS, INSTANCE_KINDS } from '@nexus/control-contracts';
import { useI18n } from '@nexus/i18n/react';
import { PlusIcon } from '@nexus/icons';
import {
  Breadcrumbs,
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
  MoneyText,
  PageHeader,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  toast,
} from '@nexus/ui';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { z } from 'zod';

import { Field, SelectField, useZodForm } from '../../lib/form';
import { useVendorPermissions } from '../auth/hooks';
import { ErrorAlert, QueryBlock, StatusPill } from '../console/common';
import { useClient, useCreateInstance, useInstances, useSubscriptions } from '../console/hooks';
import { ClientForm } from './ClientForm';

export function ClientDetailPage({ id }: { id: string }) {
  const { t } = useI18n();
  const client = useClient(id);
  const can = useVendorPermissions();
  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-4">
      <QueryBlock
        isPending={client.isPending}
        error={client.error}
        onRetry={() => void client.refetch()}
      >
        {client.data ? (
          <>
            <PageHeader
              breadcrumbs={
                <Breadcrumbs
                  label={t('cp.breadcrumbs')}
                  items={[
                    { label: t('cp.clients.title'), href: '/clients' },
                    { label: client.data.name },
                  ]}
                />
              }
              title={client.data.name}
              status={<StatusPill status={client.data.status} />}
              description={client.data.legalName ?? undefined}
            />
            <Tabs defaultValue="instances">
              <TabsList>
                <TabsTrigger value="instances">{t('cp.clients.instances')}</TabsTrigger>
                <TabsTrigger value="subscriptions">{t('cp.subscriptions.title')}</TabsTrigger>
                <TabsTrigger value="details">{t('cp.clients.details')}</TabsTrigger>
              </TabsList>
              <TabsContent value="instances" className="pt-4">
                <InstancesTab clientId={id} canWrite={can.has('cp.instance.write')} />
              </TabsContent>
              <TabsContent value="subscriptions" className="pt-4">
                <SubscriptionsTab clientId={id} canWrite={can.has('cp.subscription.write')} />
              </TabsContent>
              <TabsContent value="details" className="pt-4">
                {can.has('cp.client.write') ? (
                  <ClientForm
                    key={client.data.version}
                    client={client.data}
                    onSaved={() => undefined}
                  />
                ) : (
                  <ReadOnlyClient />
                )}
              </TabsContent>
            </Tabs>
          </>
        ) : null}
      </QueryBlock>
    </div>
  );
}

function ReadOnlyClient() {
  const { t } = useI18n();
  return <p className="text-sm text-muted-foreground">{t('cp.readOnly')}</p>;
}

function InstancesTab({ clientId, canWrite }: { clientId: string; canWrite: boolean }) {
  const { t, locale } = useI18n();
  const list = useInstances(clientId);
  const [open, setOpen] = useState(false);
  return (
    <section className="flex flex-col gap-3" aria-label={t('cp.clients.instances')}>
      {canWrite ? (
        <div>
          <Button onClick={() => setOpen(true)}>
            <PlusIcon size={16} />
            {t('cp.instances.new')}
          </Button>
        </div>
      ) : null}
      <QueryBlock isPending={list.isPending} error={list.error} onRetry={() => void list.refetch()}>
        {list.data?.length === 0 ? (
          <EmptyState title={t('cp.instances.empty')} description={t('cp.instances.emptyHint')} />
        ) : (
          <div className="relative overflow-x-auto rounded-card border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead scope="col">{t('cp.instances.name')}</TableHead>
                  <TableHead scope="col">{t('cp.instances.kind')}</TableHead>
                  <TableHead scope="col">{t('cp.instances.domain')}</TableHead>
                  <TableHead scope="col">{t('cp.clients.status')}</TableHead>
                  <TableHead scope="col">{t('cp.instances.lastHeartbeat')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {list.data?.map((i) => (
                  <TableRow key={i.id}>
                    <TableCell>
                      <Link
                        href={`/instances/${i.id}`}
                        className="font-medium underline-offset-4 hover:underline"
                      >
                        {i.name}
                      </Link>
                      <div className="text-xs text-muted-foreground">
                        {t(`cp.instances.env.${i.env}`)}
                      </div>
                    </TableCell>
                    <TableCell>{t(`cp.instances.kinds.${i.kind}`)}</TableCell>
                    <TableCell className="font-mono text-sm">{i.domain ?? '—'}</TableCell>
                    <TableCell>
                      <StatusPill status={i.status} />
                    </TableCell>
                    <TableCell>
                      {i.lastHeartbeatAt ? (
                        <DateText value={i.lastHeartbeatAt} locale={locale} mode="relative" />
                      ) : (
                        t('cp.instances.never')
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </QueryBlock>
      <NewInstanceDialog clientId={clientId} open={open} onOpenChange={setOpen} />
    </section>
  );
}

const InstanceFormSchema = z.object({
  name: z.string().trim().min(1, 'form.required').max(120),
  kind: z.enum(INSTANCE_KINDS),
  env: z.enum(INSTANCE_ENVS),
  domain: z
    .string()
    .trim()
    .toLowerCase()
    .refine(
      (v) => v === '' || /^([a-z0-9](-*[a-z0-9])*)(\.[a-z0-9](-*[a-z0-9])*)+$/.test(v),
      'cp.instances.domainRule',
    ),
});

function NewInstanceDialog({
  clientId,
  open,
  onOpenChange,
}: {
  clientId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useI18n();
  const router = useRouter();
  const create = useCreateInstance(clientId);
  const form = useZodForm(InstanceFormSchema, {
    defaultValues: { name: '', kind: 'vps', env: 'prod', domain: '' },
  });
  const submit = form.handleSubmit((v) =>
    create.mutate(
      { name: v.name, kind: v.kind, env: v.env, domain: v.domain || null },
      {
        onSuccess: (instance) => {
          toast.success(t('cp.saved'));
          onOpenChange(false);
          router.push(`/instances/${instance.id}`);
        },
      },
    ),
  );
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent closeLabel={t('cp.cancel')}>
        <form noValidate onSubmit={(e) => void submit(e)} className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle>{t('cp.instances.new')}</DialogTitle>
            <DialogDescription>{t('cp.instances.newHint')}</DialogDescription>
          </DialogHeader>
          <ErrorAlert error={create.error} />
          <Field form={form} name="name" label={t('cp.instances.name')}>
            {(p) => <Input {...p} />}
          </Field>
          <SelectField
            form={form}
            name="kind"
            label={t('cp.instances.kind')}
            options={INSTANCE_KINDS.map((k) => ({ value: k, label: t(`cp.instances.kinds.${k}`) }))}
          />
          <SelectField
            form={form}
            name="env"
            label={t('cp.instances.envLabel')}
            options={INSTANCE_ENVS.map((k) => ({ value: k, label: t(`cp.instances.env.${k}`) }))}
          />
          <Field
            form={form}
            name="domain"
            label={t('cp.instances.domain')}
            hint={t('cp.instances.domainHint')}
          >
            {(p) => <Input {...p} autoCapitalize="none" spellCheck={false} />}
          </Field>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              {t('cp.cancel')}
            </Button>
            <Button type="submit" disabled={create.isPending}>
              {t('cp.create')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function SubscriptionsTab({ clientId, canWrite }: { clientId: string; canWrite: boolean }) {
  const { t, locale } = useI18n();
  const list = useSubscriptions(clientId);
  return (
    <section className="flex flex-col gap-3" aria-label={t('cp.subscriptions.title')}>
      {canWrite ? (
        <div>
          <Button asChild>
            <Link href={`/clients/${clientId}/subscriptions/new`}>
              <PlusIcon size={16} />
              {t('cp.subscriptions.new')}
            </Link>
          </Button>
        </div>
      ) : null}
      <QueryBlock isPending={list.isPending} error={list.error} onRetry={() => void list.refetch()}>
        {list.data?.length === 0 ? (
          <EmptyState
            title={t('cp.subscriptions.empty')}
            description={t('cp.subscriptions.emptyHint')}
          />
        ) : (
          <div className="relative overflow-x-auto rounded-card border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead scope="col">{t('cp.subscriptions.plan')}</TableHead>
                  <TableHead scope="col">{t('cp.subscriptions.period')}</TableHead>
                  <TableHead scope="col">{t('cp.subscriptions.modules')}</TableHead>
                  <TableHead scope="col" className="text-end">
                    {t('cp.subscriptions.amount')}
                  </TableHead>
                  <TableHead scope="col">{t('cp.clients.status')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {list.data?.map((s) => (
                  <TableRow key={s.id}>
                    <TableCell>
                      <Link
                        href={`/clients/${clientId}/subscriptions/${s.id}`}
                        className="font-medium underline-offset-4 hover:underline"
                      >
                        {t(`cp.plans.${s.plan}`)}
                      </Link>
                    </TableCell>
                    <TableCell>
                      <DateText value={s.startsOn} locale={locale} /> –{' '}
                      <DateText value={s.endsOn} locale={locale} />
                    </TableCell>
                    <TableCell>
                      {t('cp.subscriptions.counts', {
                        modules: s.selection.modules.length,
                        features: s.selection.features.length,
                      })}
                    </TableCell>
                    <TableCell className="text-end">
                      <MoneyText amount={s.amount} locale={locale} />
                    </TableCell>
                    <TableCell>
                      <StatusPill status={s.status} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </QueryBlock>
    </section>
  );
}
