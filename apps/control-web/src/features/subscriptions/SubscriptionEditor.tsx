'use client';
// Subscription editor (04 §1, §3.3, P3-02/P3-02b): plan, period, limits, the feature selection
// (presets → tree), the live catalog total, the amount charged. Compared with the saved selection,
// the "what will be removed" panel lists what the client loses. Saved selections become the
// signed license's modules/features (P3-04).
import { todayIn } from '@nexus/contracts';
import type { CatalogResponse, Subscription } from '@nexus/control-contracts';
import { EDITIONS, SUBSCRIPTION_STATUSES } from '@nexus/control-contracts';
import { type FeatureNode, type FeatureSelection, selectionPrice } from '@nexus/core-metadata';
import { useI18n } from '@nexus/i18n/react';
import {
  Breadcrumbs,
  Button,
  Input,
  MoneyText,
  PageHeader,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Textarea,
  toast,
} from '@nexus/ui';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { z } from 'zod';

import { Field, SelectField, useZodForm } from '../../lib/form';
import { useVendorPermissions } from '../auth/hooks';
import { ErrorAlert, QueryBlock } from '../console/common';
import { useCatalog, useClient, useSaveSubscription, useSubscription } from '../console/hooks';
import { FeatureTree, RemovalPanel } from './FeatureTree';

const MONEY = /^\d{1,16}(\.\d{1,2})?$/;
const FormSchema = z
  .object({
    plan: z.enum(EDITIONS),
    startsOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'form.required'),
    endsOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'form.required'),
    maxUsers: z.coerce.number<string>().int().min(1, 'cp.subscriptions.limitRule'),
    maxCompanies: z.coerce.number<string>().int().min(1, 'cp.subscriptions.limitRule'),
    maxBranches: z.coerce.number<string>().int().min(1, 'cp.subscriptions.limitRule'),
    amount: z.string().trim().regex(MONEY, 'cp.subscriptions.amountRule'),
    status: z.enum(SUBSCRIPTION_STATUSES),
    notes: z.string().max(2000),
  })
  .refine((v) => v.endsOn > v.startsOn, {
    path: ['endsOn'],
    message: 'cp.subscriptions.periodRule',
  });

const emptySelection = (catalog: CatalogResponse): FeatureSelection => ({
  modules: catalog.tree.filter((m) => m.alwaysOn).map((m) => m.key),
  features: [],
  disabledItems: [],
  disabledFeatureData: {},
});

export function SubscriptionEditor({
  clientId,
  subscriptionId,
}: {
  clientId: string;
  subscriptionId: string | null;
}) {
  const catalog = useCatalog();
  const client = useClient(clientId);
  const sub = useSubscription(subscriptionId);
  const ready = catalog.data && client.data && (!subscriptionId || sub.data);
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4">
      <QueryBlock
        isPending={!ready && !catalog.error && !client.error && !sub.error}
        error={catalog.error ?? client.error ?? sub.error}
        onRetry={() => {
          void catalog.refetch();
          void client.refetch();
          void sub.refetch();
        }}
        rows={6}
      >
        {ready ? (
          <EditorBody
            key={sub.data?.version ?? 'new'}
            catalog={catalog.data}
            clientId={clientId}
            clientName={client.data.name}
            subscription={sub.data ?? null}
          />
        ) : null}
      </QueryBlock>
    </div>
  );
}

function EditorBody({
  catalog,
  clientId,
  clientName,
  subscription,
}: {
  catalog: CatalogResponse;
  clientId: string;
  clientName: string;
  subscription: Subscription | null;
}) {
  const { t, locale } = useI18n();
  const router = useRouter();
  const can = useVendorPermissions();
  const readOnly = !can.has('cp.subscription.write');
  const save = useSaveSubscription(clientId, subscription?.id ?? null);
  const saved = subscription?.selection ?? emptySelection(catalog);
  const [selection, setSelection] = useState<FeatureSelection>(saved);
  const [preset, setPreset] = useState<string>('');
  // Default period for a new subscription: today (Asia/Dhaka) for one year, fixed on first render.
  const [{ today, nextYear }] = useState(() => {
    const start = todayIn();
    const end = new Date(`${start}T00:00:00Z`);
    end.setUTCFullYear(end.getUTCFullYear() + 1);
    end.setUTCDate(end.getUTCDate() - 1);
    return { today: start, nextYear: end.toISOString().slice(0, 10) };
  });
  const form = useZodForm(FormSchema, {
    defaultValues: {
      plan: subscription?.plan ?? 'custom',
      startsOn: subscription?.startsOn ?? today,
      endsOn: subscription?.endsOn ?? nextYear,
      maxUsers: String(subscription?.maxUsers ?? 25),
      maxCompanies: String(subscription?.maxCompanies ?? 1),
      maxBranches: String(subscription?.maxBranches ?? 5),
      amount: subscription?.amount ?? '0',
      status: subscription?.status ?? 'draft',
      notes: subscription?.notes ?? '',
    },
  });
  const total = selectionPrice(catalog.tree as FeatureNode[], selection, catalog.prices);
  const savedKeys = new Set([...saved.modules, ...saved.features]);
  const nowKeys = new Set([...selection.modules, ...selection.features]);
  const removed = [...savedKeys].filter((k) => !nowKeys.has(k));

  const applyPreset = (key: string) => {
    const p = catalog.presets.find((x) => x.key === key);
    if (!p) return;
    setPreset(key);
    setSelection({
      ...p.selection,
      disabledItems: p.selection.disabledItems,
      disabledFeatureData: p.selection.disabledFeatureData,
    });
    if (p.kind === 'edition') form.setValue('plan', p.key as 'starter');
  };

  const submit = form.handleSubmit((v) =>
    save.mutate(
      {
        input: { ...v, notes: v.notes, selection },
        ...(subscription ? { version: subscription.version } : {}),
      },
      {
        onSuccess: (s) => {
          toast.success(t('cp.saved'));
          if (!subscription) router.replace(`/clients/${clientId}/subscriptions/${s.id}`);
        },
      },
    ),
  );

  return (
    <form noValidate onSubmit={(e) => void submit(e)} className="flex flex-col gap-6">
      <PageHeader
        breadcrumbs={
          <Breadcrumbs
            label={t('cp.breadcrumbs')}
            items={[
              { label: t('cp.clients.title'), href: '/clients' },
              { label: clientName, href: `/clients/${clientId}` },
              { label: subscription ? t('cp.subscriptions.edit') : t('cp.subscriptions.new') },
            ]}
          />
        }
        title={subscription ? t('cp.subscriptions.edit') : t('cp.subscriptions.new')}
        description={t('cp.subscriptions.editHint')}
      />
      <ErrorAlert error={save.error} />
      <section
        className="grid gap-4 rounded-card border bg-surface p-4 sm:grid-cols-3 sm:p-6"
        aria-label={t('cp.subscriptions.terms')}
      >
        <SelectField
          form={form}
          name="plan"
          label={t('cp.subscriptions.plan')}
          options={EDITIONS.map((e) => ({ value: e, label: t(`cp.plans.${e}`) }))}
          disabled={readOnly}
        />
        <Field form={form} name="startsOn" label={t('cp.subscriptions.startsOn')}>
          {(p) => <Input {...p} type="date" disabled={readOnly} />}
        </Field>
        <Field form={form} name="endsOn" label={t('cp.subscriptions.endsOn')}>
          {(p) => <Input {...p} type="date" disabled={readOnly} />}
        </Field>
        <Field form={form} name="maxUsers" label={t('cp.subscriptions.maxUsers')}>
          {(p) => <Input {...p} inputMode="numeric" disabled={readOnly} />}
        </Field>
        <Field form={form} name="maxCompanies" label={t('cp.subscriptions.maxCompanies')}>
          {(p) => <Input {...p} inputMode="numeric" disabled={readOnly} />}
        </Field>
        <Field form={form} name="maxBranches" label={t('cp.subscriptions.maxBranches')}>
          {(p) => <Input {...p} inputMode="numeric" disabled={readOnly} />}
        </Field>
        <SelectField
          form={form}
          name="status"
          label={t('cp.clients.status')}
          options={SUBSCRIPTION_STATUSES.map((s) => ({ value: s, label: t(`cp.status.${s}`) }))}
          disabled={readOnly}
        />
        <Field form={form} name="amount" label={t('cp.subscriptions.amountMonthly')}>
          {(p) => <Input {...p} inputMode="decimal" disabled={readOnly} />}
        </Field>
        <div className="flex flex-col justify-end gap-1">
          <span className="text-sm text-muted-foreground">
            {t('cp.subscriptions.catalogTotal')}
          </span>
          <span
            className="flex items-center gap-2 text-lg font-semibold"
            data-testid="catalog-total"
          >
            <MoneyText amount={total} locale={locale} />
            {!readOnly ? (
              <Button
                type="button"
                variant="link"
                size="sm"
                onClick={() => form.setValue('amount', total, { shouldDirty: true })}
              >
                {t('cp.subscriptions.useTotal')}
              </Button>
            ) : null}
          </span>
        </div>
        <Field form={form} name="notes" label={t('cp.clients.notes')} className="sm:col-span-3">
          {(p) => <Textarea {...p} rows={2} disabled={readOnly} />}
        </Field>
      </section>

      <section className="flex flex-col gap-3" aria-labelledby="features-heading">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 id="features-heading" className="text-base font-semibold">
              {t('cp.subscriptions.features')}
            </h2>
            <p className="text-sm text-muted-foreground">{t('cp.subscriptions.featuresHint')}</p>
          </div>
          {!readOnly ? (
            <Select value={preset} onValueChange={applyPreset}>
              <SelectTrigger className="w-64" aria-label={t('cp.subscriptions.startFrom')}>
                <SelectValue placeholder={t('cp.subscriptions.startFrom')} />
              </SelectTrigger>
              <SelectContent>
                {catalog.presets.map((p) => (
                  <SelectItem key={p.key} value={p.key}>
                    {(locale === 'bn' ? p.label.bn : undefined) ?? p.label.en} ·{' '}
                    {t(`cp.presets.${p.kind}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : null}
        </div>
        <FeatureTree
          catalog={catalog}
          selection={selection}
          onChange={setSelection}
          disabled={readOnly}
        />
        {subscription && removed.length ? (
          <div className="flex flex-col gap-2">
            <p className="text-sm font-medium">
              {t('cp.subscriptions.removedSinceSave', { count: removed.length })}
            </p>
            <RemovalPanel remove={removed} />
          </div>
        ) : null}
      </section>

      {!readOnly ? (
        <div className="sticky bottom-0 flex justify-end gap-2 border-t bg-background/95 py-3">
          <Button type="button" variant="ghost" onClick={() => router.push(`/clients/${clientId}`)}>
            {t('cp.cancel')}
          </Button>
          <Button type="submit" disabled={save.isPending}>
            {save.isPending ? t('cp.saving') : t('cp.save')}
          </Button>
        </div>
      ) : null}
    </form>
  );
}
