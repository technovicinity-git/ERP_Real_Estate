'use client';
// Gateway set-up (P8-04; reports-bd-payments.md C "Settings"), menu Online payments ▸ Gateway
// set-up. Settings pattern (14 §4): the SSLCommerz store (sandbox or live), its id and password
// (write-only: "saved" is shown, never the value), this ERP's public address (links and the
// gateway's callbacks), the gateway clearing account receipts go into and the charges account,
// how long links stay valid, on / off; "Test connection" asks the gateway with what is saved;
// the IPN address to register in the SSLCommerz merchant panel.
import {
  isApiError,
  useCan,
  useLookupSearch,
  usePaymentGateway,
  useSavePaymentGateway,
  useTestPaymentGateway,
} from '@nexus/api-client';
import type { PaymentGateway } from '@nexus/contracts';
import { formatDateTime } from '@nexus/i18n';
import { useI18n } from '@nexus/i18n/react';
import {
  Button,
  Checkbox,
  FormField,
  InlineAlert,
  Input,
  LookupInput,
  NativeSelect,
  PageHeader,
  toast,
} from '@nexus/ui';
import { useState } from 'react';

import { QueryState, RequirePermission } from '../admin/common';
import { useFormLabels } from '../metadata/labels';

export function GatewaySetup() {
  return (
    <RequirePermission permission="menu.pay.gateway">
      <GatewaySetupBody />
    </RequirePermission>
  );
}

function GatewaySetupBody() {
  const { t } = useI18n();
  const query = usePaymentGateway();
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-6">
      <PageHeader title={t('pay.gateway.title')} description={t('pay.gateway.description')} />
      <QueryState
        isPending={query.isPending}
        error={query.error}
        onRetry={() => void query.refetch()}
      >
        {query.data ? <GatewayForm key={query.data.testedAt ?? 'new'} data={query.data} /> : null}
      </QueryState>
    </div>
  );
}

function GatewayForm({ data }: { data: PaymentGateway }) {
  const { t, locale } = useI18n();
  const canEdit = useCan('pay.gateway.update');
  const save = useSavePaymentGateway();
  const test = useTestPaymentGateway();
  const search = useLookupSearch();
  const labels = useFormLabels();
  const [mode, setMode] = useState(data.mode);
  const [storeId, setStoreId] = useState(data.storeId ?? '');
  const [password, setPassword] = useState('');
  const [publicUrl, setPublicUrl] = useState(
    data.publicUrl ?? (typeof window === 'undefined' ? '' : window.location.origin),
  );
  const [clearing, setClearing] = useState(data.clearingAccountId ?? '');
  const [charges, setCharges] = useState<string | null>(data.chargesAccountId);
  const [chargesTitle, setChargesTitle] = useState<string | null>(null);
  const [days, setDays] = useState(String(data.linkValidDays));
  const [active, setActive] = useState(data.active);
  const [problem, setProblem] = useState<string | null>(null);
  const accountName = (a: PaymentGateway['cashBankAccounts'][number]) =>
    `${a.code} — ${locale === 'bn' && a.nameBn ? a.nameBn : a.name}`;

  const submit = () => {
    setProblem(null);
    if (!charges) {
      setProblem(t('pay.gateway.chargesRequired'));
      return;
    }
    void save
      .mutateAsync({
        mode,
        storeId: storeId.trim(),
        ...(password ? { storePassword: password } : {}),
        publicUrl: publicUrl.trim(),
        clearingAccountId: clearing,
        chargesAccountId: charges,
        linkValidDays: Number(days) || 7,
        active,
      })
      .then(() => {
        setPassword('');
        toast.success(t('pay.gateway.saved'));
      })
      .catch((e: unknown) => setProblem(isApiError(e) ? e.message : t('errors.network')));
  };

  return (
    <form
      className="flex flex-col gap-5"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      {problem ? <InlineAlert>{problem}</InlineAlert> : null}
      {data.mode === 'live' && data.active ? null : (
        <InlineAlert tone="info">{t('pay.gateway.sandboxNote')}</InlineAlert>
      )}
      <fieldset disabled={!canEdit} className="grid gap-4 sm:grid-cols-2">
        <FormField label={t('pay.gateway.mode')}>
          {(p) => (
            <NativeSelect
              {...p}
              value={mode}
              onChange={(e) => setMode(e.target.value === 'live' ? 'live' : 'sandbox')}
            >
              <option value="sandbox">{t('pay.gateway.sandbox')}</option>
              <option value="live">{t('pay.gateway.live')}</option>
            </NativeSelect>
          )}
        </FormField>
        <FormField label={t('pay.gateway.storeId')}>
          {(p) => (
            <Input
              {...p}
              value={storeId}
              autoComplete="off"
              maxLength={30}
              required
              onChange={(e) => setStoreId(e.target.value)}
            />
          )}
        </FormField>
        <FormField
          label={t('pay.gateway.password')}
          hint={data.hasPassword ? t('pay.gateway.passwordSaved') : t('pay.gateway.passwordHint')}
        >
          {(p) => (
            <Input
              {...p}
              type="password"
              autoComplete="new-password"
              value={password}
              maxLength={60}
              onChange={(e) => setPassword(e.target.value)}
            />
          )}
        </FormField>
        <FormField label={t('pay.gateway.publicUrl')} hint={t('pay.gateway.publicUrlHint')}>
          {(p) => (
            <Input
              {...p}
              type="url"
              value={publicUrl}
              required
              onChange={(e) => setPublicUrl(e.target.value)}
            />
          )}
        </FormField>
        <FormField label={t('pay.gateway.clearing')} hint={t('pay.gateway.clearingHint')}>
          {(p) => (
            <NativeSelect
              {...p}
              value={clearing}
              required
              onChange={(e) => setClearing(e.target.value)}
            >
              <option value="">{t('pay.gateway.choose')}</option>
              {data.cashBankAccounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {accountName(a)}
                </option>
              ))}
            </NativeSelect>
          )}
        </FormField>
        <FormField label={t('pay.gateway.charges')}>
          {(p) => (
            <LookupInput
              id={p.id}
              value={charges}
              title={chargesTitle}
              search={(text) => search('accounting.account', text)}
              onChange={(value, option) => {
                setCharges(value);
                setChargesTitle(option?.title ?? null);
              }}
              labels={labels}
              describedBy={p['aria-describedby']}
            />
          )}
        </FormField>
        <FormField label={t('pay.gateway.days')}>
          {(p) => (
            <Input
              {...p}
              type="number"
              min={1}
              max={90}
              value={days}
              onChange={(e) => setDays(e.target.value)}
            />
          )}
        </FormField>
        <label className="flex min-h-10 items-center gap-2 self-end text-sm">
          <Checkbox checked={active} onCheckedChange={(v) => setActive(v === true)} />
          {t('pay.gateway.active')}
        </label>
      </fieldset>
      {canEdit ? (
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={save.isPending}>
            {t('pay.gateway.save')}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={test.isPending || !data.configured}
            onClick={() =>
              void test
                .mutateAsync()
                .then((out) => (out.ok ? toast.success(out.message) : toast.error(out.message)))
                .catch((e: unknown) => toast.error(isApiError(e) ? e.message : t('errors.network')))
            }
          >
            {t('pay.gateway.test')}
          </Button>
        </div>
      ) : null}
      <section aria-labelledby="pay-ipn-h" className="flex flex-col gap-1 rounded-card border p-4">
        <h2 id="pay-ipn-h" className="text-base font-semibold">
          {t('pay.gateway.ipnTitle')}
        </h2>
        <p className="text-sm text-muted-foreground">{t('pay.gateway.ipnHelp')}</p>
        <code className="break-all rounded bg-muted px-2 py-1 text-sm">
          {data.ipnUrl ?? t('pay.gateway.ipnAfterSave')}
        </code>
        {data.testedAt ? (
          <p className="text-sm">
            {t('pay.gateway.lastTest', {
              at: formatDateTime(data.testedAt, { locale }),
              result: data.testResult ?? '',
            })}
          </p>
        ) : null}
      </section>
    </form>
  );
}
