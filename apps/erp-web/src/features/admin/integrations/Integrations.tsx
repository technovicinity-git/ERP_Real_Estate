'use client';
// Platform settings → Integrations (P1-10): the client sets up their own e-mail (SMTP) and SMS
// (any HTTP gateway) providers. Ready-made presets fill the form; every field stays editable.
// Several providers per channel are tried in order (failover). Secrets are write-only.
import {
  isApiError,
  useCan,
  useCreateProvider,
  useDeleteProvider,
  useProviderPresets,
  useProviders,
  useTestProvider,
  useUpdateProvider,
} from '@nexus/api-client';
import type {
  MessageChannelValue,
  ProviderPresetView,
  ProviderView,
  TestProviderResponse,
} from '@nexus/contracts';
import type { MessageKey } from '@nexus/i18n';
import { useI18n } from '@nexus/i18n/react';
import { ChevronDownIcon, ChevronUpIcon, CloseIcon } from '@nexus/icons';
import {
  Button,
  Checkbox,
  ConfirmDialog,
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
  PasswordInput,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  StatusBadge,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Textarea,
  toast,
} from '@nexus/ui';
import { useId, useMemo, useState } from 'react';
import {
  Controller,
  type FieldValues,
  type Path,
  useFieldArray,
  type UseFormReturn,
  useWatch,
} from 'react-hook-form';
import { z } from 'zod';

import { Field, SelectField, useZodForm } from '../../../lib/form';
import { ErrorAlert, QueryState } from '../common';
import {
  AUTH_TYPES,
  emailConfig,
  type EmailForm,
  emailFormFrom,
  formFieldOf,
  type Pair,
  secretsUpdate,
  smsConfig,
  type SmsForm,
  smsFormFrom,
  smsSecretNames,
} from './model';

const AUTH_LABELS: Record<(typeof AUTH_TYPES)[number], MessageKey> = {
  none: 'admin.integrations.authNone',
  basic: 'admin.integrations.authBasic',
  bearer: 'admin.integrations.authBearer',
  header: 'admin.integrations.authHeader',
  query: 'admin.integrations.authQuery',
};

type Editing =
  | { mode: 'create'; channel: MessageChannelValue }
  | { mode: 'edit'; provider: ProviderView }
  | null;

export function Integrations() {
  const { t } = useI18n();
  const providers = useProviders();
  const presets = useProviderPresets();
  const canEdit = useCan('core.integration.update');
  const update = useUpdateProvider();
  const remove = useDeleteProvider();
  const [editing, setEditing] = useState<Editing>(null);
  const [testing, setTesting] = useState<ProviderView | null>(null);
  const [deleting, setDeleting] = useState<ProviderView | null>(null);

  const ofChannel = (channel: MessageChannelValue) =>
    (providers.data?.items ?? []).filter((p) => p.channel === channel);

  /** Moves a provider one step up/down the failover order (swaps priorities). */
  const move = (list: ProviderView[], index: number, by: -1 | 1) => {
    const a = list[index];
    const b = list[index + by];
    if (!a || !b) return;
    const pa = a.priority === b.priority ? b.priority + (by === 1 ? 1 : -1) : b.priority;
    update.mutate({ id: a.id, version: a.version, priority: Math.max(1, pa) });
    update.mutate({ id: b.id, version: b.version, priority: a.priority });
  };

  const channelPanel = (channel: MessageChannelValue) => {
    const list = ofChannel(channel);
    return (
      <TabsContent value={channel} className="flex flex-col gap-3">
        {channel === 'email' && !list.some((p) => p.enabled) ? (
          <InlineAlert tone="info">
            {providers.data?.emailFallback
              ? t('admin.integrations.emailFallback')
              : t('admin.integrations.emailNone')}
          </InlineAlert>
        ) : null}
        {channel === 'sms' && !list.some((p) => p.enabled) ? (
          <InlineAlert tone="warning">{t('admin.integrations.smsNone')}</InlineAlert>
        ) : null}
        {list.length > 1 ? (
          <p className="text-sm text-muted-foreground">{t('admin.integrations.failoverHint')}</p>
        ) : null}
        {list.length ? (
          <ol className="flex flex-col gap-2">
            {list.map((p, i) => (
              <li
                key={p.id}
                className="flex flex-col gap-3 rounded-card border bg-surface p-4 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex min-w-0 flex-col gap-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm text-muted-foreground tabular-nums">{i + 1}.</span>
                    <span className="font-medium break-words">{p.name}</span>
                    <StatusBadge tone={p.enabled ? 'success' : 'neutral'}>
                      {p.enabled
                        ? t('admin.integrations.enabled')
                        : t('admin.integrations.disabled')}
                    </StatusBadge>
                  </div>
                  <span className="text-xs break-all text-muted-foreground">
                    {presetLabel(presets.data?.items, p.preset, p.channel) ?? p.kind}
                    {' · '}
                    {endpointOf(p)}
                  </span>
                </div>
                {canEdit ? (
                  <div className="flex flex-wrap gap-1">
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={i === 0 || update.isPending}
                      aria-label={t('admin.integrations.moveUp', { name: p.name })}
                      onClick={() => move(list, i, -1)}
                    >
                      <ChevronUpIcon size={16} />
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={i === list.length - 1 || update.isPending}
                      aria-label={t('admin.integrations.moveDown', { name: p.name })}
                      onClick={() => move(list, i, 1)}
                    >
                      <ChevronDownIcon size={16} />
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      aria-label={t('admin.integrations.testNamed', { name: p.name })}
                      onClick={() => setTesting(p)}
                    >
                      {t('admin.integrations.test')}
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      aria-label={t('admin.integrations.editNamed', { name: p.name })}
                      onClick={() => setEditing({ mode: 'edit', provider: p })}
                    >
                      {t('admin.integrations.edit')}
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label={t('admin.integrations.deleteNamed', { name: p.name })}
                      onClick={() => setDeleting(p)}
                    >
                      {t('admin.integrations.delete')}
                    </Button>
                  </div>
                ) : null}
              </li>
            ))}
          </ol>
        ) : (
          <EmptyState
            headingLevel={2}
            title={
              channel === 'email'
                ? t('admin.integrations.emptyEmail')
                : t('admin.integrations.emptySms')
            }
            description={t('admin.integrations.emptyDescription')}
          />
        )}
        {canEdit ? (
          <div>
            <Button onClick={() => setEditing({ mode: 'create', channel })}>
              {channel === 'email'
                ? t('admin.integrations.addEmail')
                : t('admin.integrations.addSms')}
            </Button>
          </div>
        ) : null}
      </TabsContent>
    );
  };

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4">
      <PageHeader
        title={t('admin.integrations.title')}
        description={t('admin.integrations.description')}
      />
      <ErrorAlert error={update.error ?? remove.error} />
      <QueryState
        isPending={providers.isPending || presets.isPending}
        error={providers.error ?? presets.error}
        onRetry={() => {
          void providers.refetch();
          void presets.refetch();
        }}
      >
        <Tabs defaultValue="email">
          <TabsList>
            <TabsTrigger value="email">{t('admin.integrations.email')}</TabsTrigger>
            <TabsTrigger value="sms">{t('admin.integrations.sms')}</TabsTrigger>
          </TabsList>
          {channelPanel('email')}
          {channelPanel('sms')}
        </Tabs>
      </QueryState>

      <Dialog open={editing !== null} onOpenChange={(o) => !o && setEditing(null)}>
        <DialogContent
          closeLabel={t('shell.nav.close')}
          className="max-h-[90dvh] max-w-3xl overflow-y-auto"
        >
          {editing && presets.data ? (
            <ProviderDialog
              key={editing.mode === 'edit' ? editing.provider.id : `new-${editing.channel}`}
              editing={editing}
              presets={presets.data.items}
              onDone={() => setEditing(null)}
            />
          ) : null}
        </DialogContent>
      </Dialog>

      <Dialog open={testing !== null} onOpenChange={(o) => !o && setTesting(null)}>
        <DialogContent closeLabel={t('shell.nav.close')} className="max-w-lg">
          {testing ? <TestDialog provider={testing} onDone={() => setTesting(null)} /> : null}
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(o) => !o && setDeleting(null)}
        tone="danger"
        title={t('admin.integrations.deleteTitle')}
        description={t('admin.integrations.deleteDescription')}
        confirmLabel={t('admin.integrations.delete')}
        cancelLabel={t('security.cancel')}
        onConfirm={() =>
          remove.mutateAsync({ id: deleting!.id, version: deleting!.version }).then(() => {
            toast.success(t('admin.integrations.deleted'));
          })
        }
      />
    </div>
  );
}

/** Where it sends: the SMTP host or the gateway URL. */
function endpointOf(p: ProviderView): string {
  const v = p.config['host'] ?? p.config['url'];
  return typeof v === 'string' ? v : '';
}

function presetLabel(
  presets: readonly ProviderPresetView[] | undefined,
  key: string | null,
  channel: MessageChannelValue,
) {
  return presets?.find((p) => p.key === key && p.channel === channel)?.label ?? null;
}

// ------------------------------------------------------------------ provider dialog

function ProviderDialog({
  editing,
  presets,
  onDone,
}: {
  editing: NonNullable<Editing>;
  presets: readonly ProviderPresetView[];
  onDone: () => void;
}) {
  const { t } = useI18n();
  const existing = editing.mode === 'edit' ? editing.provider : null;
  const channel = existing?.channel ?? (editing.mode === 'create' ? editing.channel : 'email');
  const choices = presets.filter((p) => p.channel === channel);
  const [presetKey, setPresetKey] = useState<string>(
    existing?.preset ?? choices.find((p) => p.key === 'custom')?.key ?? choices[0]?.key ?? 'custom',
  );
  const preset = choices.find((p) => p.key === presetKey) ?? null;
  const presetId = useId();

  return (
    <>
      <DialogHeader>
        <DialogTitle>
          {existing
            ? t('admin.integrations.editTitle')
            : channel === 'email'
              ? t('admin.integrations.addEmail')
              : t('admin.integrations.addSms')}
        </DialogTitle>
        <DialogDescription>{t('admin.integrations.formDescription')}</DialogDescription>
      </DialogHeader>
      {existing ? null : (
        <div className="flex flex-col gap-1.5">
          <label htmlFor={presetId} className="text-sm font-medium">
            {t('admin.integrations.preset')}
          </label>
          <Select value={presetKey} onValueChange={setPresetKey}>
            <SelectTrigger id={presetId}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {choices.map((p) => (
                <SelectItem key={p.key} value={p.key}>
                  {p.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}
      {preset ? (
        <InlineAlert tone={preset.verify ? 'warning' : 'info'}>
          {preset.verify ? `${t('admin.integrations.verifyPreset')} ` : ''}
          {preset.hint}
          {preset.docsUrl ? (
            <>
              {' '}
              <a
                href={preset.docsUrl}
                target="_blank"
                rel="noreferrer noopener"
                className="underline"
              >
                {t('admin.integrations.docs')}
              </a>
            </>
          ) : null}
        </InlineAlert>
      ) : null}
      {channel === 'email' ? (
        <EmailProviderForm key={presetKey} existing={existing} preset={preset} onDone={onDone} />
      ) : (
        <SmsProviderForm key={presetKey} existing={existing} preset={preset} onDone={onDone} />
      )}
    </>
  );
}

/** Puts server errors (`config.url`, `name`…) on the form fields; true when one was placed. */
function placeServerErrors<T extends FieldValues>(
  form: UseFormReturn<T, unknown, unknown>,
  error: unknown,
  message: string,
): boolean {
  if (!isApiError(error)) return false;
  let placed = false;
  for (const d of error.details ?? []) {
    const field = formFieldOf(d.path);
    if (!field) continue;
    form.setError(field as Path<T>, { type: 'server', message: `${message} (${d.message})` });
    placed = true;
  }
  return placed;
}

function useSave(
  existing: ProviderView | null,
  channel: MessageChannelValue,
  preset: string | null,
) {
  const create = useCreateProvider();
  const update = useUpdateProvider();
  const save = (
    values: { name: string; enabled: boolean },
    config: Record<string, unknown>,
    secrets: Record<string, string | null>,
    handlers: { onSuccess: () => void; onError: (e: unknown) => void },
  ) => {
    if (existing) {
      update.mutate(
        {
          id: existing.id,
          version: existing.version,
          name: values.name,
          enabled: values.enabled,
          config,
          secrets,
        },
        handlers,
      );
    } else {
      create.mutate(
        { channel, name: values.name, preset, config, secrets, enabled: values.enabled },
        handlers,
      );
    }
  };
  return {
    save,
    pending: create.isPending || update.isPending,
    error: create.error ?? update.error,
  };
}

function SecretFields({
  names,
  saved,
  values,
  onChange,
  cleared,
  onClear,
}: {
  names: readonly string[];
  saved: ProviderView['secrets'];
  values: Record<string, string>;
  onChange: (name: string, value: string) => void;
  cleared: ReadonlySet<string>;
  onClear: (name: string, clear: boolean) => void;
}) {
  const { t } = useI18n();
  const base = useId();
  if (!names.length) return null;
  return (
    <fieldset className="flex flex-col gap-3 rounded-card border p-3">
      <legend className="px-1 text-sm font-semibold">{t('admin.integrations.secrets')}</legend>
      <p className="text-xs text-muted-foreground">{t('admin.integrations.secretsHint')}</p>
      {names.map((name) => {
        const id = `${base}-${name}`;
        const isSaved = saved[name]?.set === true && !cleared.has(name);
        return (
          <div key={name} className="flex flex-col gap-1.5">
            <label htmlFor={id} className="text-sm font-medium">
              {name}
            </label>
            <PasswordInput
              id={id}
              autoComplete="new-password"
              value={values[name] ?? ''}
              placeholder={isSaved ? t('admin.integrations.secretSaved') : ''}
              onChange={(e) => onChange(name, e.target.value)}
              showLabel={t('auth.login.showPassword')}
              hideLabel={t('auth.login.hidePassword')}
            />
            {saved[name]?.set ? (
              <label className="flex items-center gap-2 text-xs">
                <Checkbox
                  checked={cleared.has(name)}
                  onCheckedChange={(on) => onClear(name, on === true)}
                />
                {t('admin.integrations.secretClear')}
              </label>
            ) : null}
          </div>
        );
      })}
    </fieldset>
  );
}

function useSecrets() {
  const [values, setValues] = useState<Record<string, string>>({});
  const [cleared, setCleared] = useState<Set<string>>(new Set());
  return {
    values,
    cleared,
    onChange: (name: string, value: string) => setValues((v) => ({ ...v, [name]: value })),
    onClear: (name: string, clear: boolean) =>
      setCleared((c) => {
        const next = new Set(c);
        if (clear) next.add(name);
        else next.delete(name);
        return next;
      }),
  };
}

const NumberText = z.string().regex(/^\d+$/, 'form.invalid');

const EmailSchema = z.object({
  name: z.string().trim().min(1, 'form.required').max(120, 'form.invalid'),
  enabled: z.boolean(),
  host: z.string().trim().min(1, 'form.required'),
  port: NumberText,
  security: z.enum(['none', 'starttls', 'tls']),
  username: z.string(),
  fromAddress: z.email('form.invalid'),
  fromName: z.string(),
  replyTo: z.union([z.literal(''), z.email('form.invalid')]),
  allowInvalidCerts: z.boolean(),
  timeoutMs: NumberText,
  secrets: z.record(z.string(), z.string()),
});

function EmailProviderForm({
  existing,
  preset,
  onDone,
}: {
  existing: ProviderView | null;
  preset: ProviderPresetView | null;
  onDone: () => void;
}) {
  const { t } = useI18n();
  const defaults: EmailForm = existing
    ? emailFormFrom(existing.name, existing.enabled, existing.config)
    : emailFormFrom(preset?.label ?? '', true, preset?.config ?? {});
  const form = useZodForm(EmailSchema, { defaultValues: defaults });
  const secrets = useSecrets();
  const { save, pending, error } = useSave(existing, 'email', preset?.key ?? null);

  const submit = form.handleSubmit((v) =>
    save(v, emailConfig(v), secretsUpdate(secrets.values, ['password'], secrets.cleared), {
      onSuccess: () => {
        toast.success(t('admin.saved'));
        onDone();
      },
      onError: (e) => placeServerErrors(form, e, t('admin.integrations.invalidField')),
    }),
  );

  return (
    <form noValidate onSubmit={(e) => void submit(e)} className="flex flex-col gap-4">
      {error && !(isApiError(error) && error.code === 'VALIDATION_FAILED') ? (
        <ErrorAlert error={error} />
      ) : null}
      <Field form={form} name="name" label={t('admin.integrations.name')}>
        {(field) => <Input {...field} />}
      </Field>
      <div className="grid gap-4 sm:grid-cols-3">
        <Field
          form={form}
          name="host"
          label={t('admin.integrations.host')}
          className="sm:col-span-2"
        >
          {(field) => <Input {...field} autoComplete="off" spellCheck={false} />}
        </Field>
        <Field form={form} name="port" label={t('admin.integrations.port')}>
          {(field) => <Input {...field} inputMode="numeric" />}
        </Field>
      </div>
      <SelectField
        form={form}
        name="security"
        label={t('admin.integrations.security')}
        options={[
          { value: 'starttls', label: t('admin.integrations.securityStarttls') },
          { value: 'tls', label: t('admin.integrations.securityTls') },
          { value: 'none', label: t('admin.integrations.securityNone') },
        ]}
      />
      <Field form={form} name="username" label={t('admin.integrations.username')}>
        {(field) => <Input {...field} autoComplete="off" spellCheck={false} />}
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field form={form} name="fromAddress" label={t('admin.integrations.fromAddress')}>
          {(field) => <Input {...field} type="email" autoComplete="off" />}
        </Field>
        <Field form={form} name="fromName" label={t('admin.integrations.fromName')}>
          {(field) => <Input {...field} />}
        </Field>
      </div>
      <Field form={form} name="replyTo" label={t('admin.integrations.replyTo')}>
        {(field) => <Input {...field} type="email" autoComplete="off" />}
      </Field>
      <SecretFields names={['password']} saved={existing?.secrets ?? {}} {...secrets} />
      <details className="rounded-card border p-3">
        <summary className="cursor-pointer text-sm font-medium">
          {t('admin.integrations.advanced')}
        </summary>
        <div className="mt-3 flex flex-col gap-3">
          <Field form={form} name="timeoutMs" label={t('admin.integrations.timeout')}>
            {(field) => <Input {...field} inputMode="numeric" />}
          </Field>
          <CheckboxField
            form={form}
            name="allowInvalidCerts"
            label={t('admin.integrations.allowInvalidCerts')}
          />
        </div>
      </details>
      <CheckboxField form={form} name="enabled" label={t('admin.integrations.enabledHint')} />
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onDone}>
          {t('security.cancel')}
        </Button>
        <Button type="submit" disabled={pending}>
          {pending ? t('admin.saving') : t('admin.save')}
        </Button>
      </DialogFooter>
    </form>
  );
}

function CheckboxField<T extends FieldValues>({
  form,
  name,
  label,
}: {
  form: UseFormReturn<T, unknown, unknown>;
  name: Path<T>;
  label: string;
}) {
  const id = useId();
  return (
    <Controller
      control={form.control}
      name={name}
      render={({ field }) => (
        <div className="flex items-center gap-3">
          <Checkbox
            id={id}
            ref={field.ref}
            checked={field.value === true}
            onCheckedChange={(on) => field.onChange(on === true)}
            onBlur={field.onBlur}
          />
          <label htmlFor={id} className="text-sm">
            {label}
          </label>
        </div>
      )}
    />
  );
}

const PairSchema = z.object({ key: z.string(), value: z.string() });
const SmsSchema = z.object({
  name: z.string().trim().min(1, 'form.required').max(120, 'form.invalid'),
  enabled: z.boolean(),
  method: z.enum(['GET', 'POST']),
  url: z
    .string()
    .trim()
    .regex(/^https?:\/\/\S+$/, 'admin.integrations.urlInvalid'),
  bodyType: z.enum(['none', 'form', 'json', 'raw']),
  query: z.array(PairSchema),
  body: z.array(PairSchema),
  rawBody: z.string(),
  rawContentType: z.string(),
  headers: z.array(PairSchema),
  authType: z.enum(AUTH_TYPES),
  authUsername: z.string(),
  authName: z.string(),
  authPrefix: z.string(),
  secretNames: z.string().regex(/^[\w\s,]*$/, 'form.invalid'),
  phoneFormat: z.enum(['e164', 'intl', 'local']),
  countryCode: z.string().regex(/^\d{1,4}$/, 'form.invalid'),
  sender: z.string(),
  unicodeMode: z.enum(['never', 'auto', 'always']),
  unicodeParams: z.array(PairSchema),
  successStatuses: z.string().regex(/^[\d\s,]*$/, 'form.invalid'),
  bodyContains: z.string(),
  jsonPath: z.string(),
  jsonEquals: z.string(),
  messageIdPath: z.string(),
  messageIdRegex: z.string(),
  timeoutMs: NumberText,
  maxParts: NumberText,
  secrets: z.record(z.string(), z.string()),
});

function SmsProviderForm({
  existing,
  preset,
  onDone,
}: {
  existing: ProviderView | null;
  preset: ProviderPresetView | null;
  onDone: () => void;
}) {
  const { t } = useI18n();
  const defaults: SmsForm = existing
    ? smsFormFrom(existing.name, existing.enabled, existing.config)
    : smsFormFrom(preset?.label ?? '', true, preset?.config ?? {});
  const form = useZodForm(SmsSchema, { defaultValues: defaults });
  const secrets = useSecrets();
  const { save, pending, error } = useSave(existing, 'sms', preset?.key ?? null);
  const [method, bodyType, authType, secretNames, unicodeMode] = useWatch({
    control: form.control,
    name: ['method', 'bodyType', 'authType', 'secretNames', 'unicodeMode'],
  });
  const names = useMemo(() => smsSecretNames({ authType, secretNames }), [authType, secretNames]);

  const submit = form.handleSubmit((v) =>
    save(v, smsConfig(v), secretsUpdate(secrets.values, names, secrets.cleared), {
      onSuccess: () => {
        toast.success(t('admin.saved'));
        onDone();
      },
      onError: (e) => placeServerErrors(form, e, t('admin.integrations.invalidField')),
    }),
  );

  return (
    <form noValidate onSubmit={(e) => void submit(e)} className="flex flex-col gap-4">
      {error && !(isApiError(error) && error.code === 'VALIDATION_FAILED') ? (
        <ErrorAlert error={error} />
      ) : null}
      <Field form={form} name="name" label={t('admin.integrations.name')}>
        {(field) => <Input {...field} />}
      </Field>
      <p className="text-xs text-muted-foreground">{t('admin.integrations.placeholdersHint')}</p>
      <div className="grid gap-4 sm:grid-cols-4">
        <SelectField
          form={form}
          name="method"
          label={t('admin.integrations.method')}
          options={[
            { value: 'POST', label: 'POST' },
            { value: 'GET', label: 'GET' },
          ]}
        />
        <Field form={form} name="url" label={t('admin.integrations.url')} className="sm:col-span-3">
          {(field) => (
            <Input {...field} className="font-mono" autoComplete="off" spellCheck={false} />
          )}
        </Field>
      </div>
      <PairsEditor form={form} name="query" label={t('admin.integrations.query')} />
      {method === 'POST' ? (
        <>
          <SelectField
            form={form}
            name="bodyType"
            label={t('admin.integrations.bodyType')}
            options={[
              { value: 'form', label: t('admin.integrations.bodyForm') },
              { value: 'json', label: t('admin.integrations.bodyJson') },
              { value: 'raw', label: t('admin.integrations.bodyRaw') },
              { value: 'none', label: t('admin.integrations.bodyNone') },
            ]}
          />
          {bodyType === 'form' || bodyType === 'json' ? (
            <PairsEditor form={form} name="body" label={t('admin.integrations.bodyFields')} />
          ) : null}
          {bodyType === 'raw' ? (
            <>
              <Field form={form} name="rawContentType" label={t('admin.integrations.contentType')}>
                {(field) => <Input {...field} className="font-mono" />}
              </Field>
              <Field form={form} name="rawBody" label={t('admin.integrations.rawBody')}>
                {(field) => (
                  <Textarea {...field} rows={5} className="font-mono" spellCheck={false} />
                )}
              </Field>
            </>
          ) : null}
        </>
      ) : null}
      <PairsEditor form={form} name="headers" label={t('admin.integrations.headers')} />

      <fieldset className="flex flex-col gap-3 rounded-card border p-3">
        <legend className="px-1 text-sm font-semibold">{t('admin.integrations.auth')}</legend>
        <SelectField
          form={form}
          name="authType"
          label={t('admin.integrations.authType')}
          options={AUTH_TYPES.map((a) => ({ value: a, label: t(AUTH_LABELS[a]) }))}
        />
        {authType === 'basic' ? (
          <Field form={form} name="authUsername" label={t('admin.integrations.username')}>
            {(field) => <Input {...field} autoComplete="off" />}
          </Field>
        ) : null}
        {authType === 'header' || authType === 'query' ? (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field
              form={form}
              name="authName"
              label={
                authType === 'header'
                  ? t('admin.integrations.headerName')
                  : t('admin.integrations.paramName')
              }
            >
              {(field) => <Input {...field} className="font-mono" />}
            </Field>
            {authType === 'header' ? (
              <Field form={form} name="authPrefix" label={t('admin.integrations.prefix')}>
                {(field) => <Input {...field} className="font-mono" />}
              </Field>
            ) : null}
          </div>
        ) : null}
        <Field
          form={form}
          name="secretNames"
          label={t('admin.integrations.secretNames')}
          hint={t('admin.integrations.secretNamesHint')}
        >
          {(field) => <Input {...field} className="font-mono" />}
        </Field>
      </fieldset>
      <SecretFields names={names} saved={existing?.secrets ?? {}} {...secrets} />

      <div className="grid gap-4 sm:grid-cols-3">
        <SelectField
          form={form}
          name="phoneFormat"
          label={t('admin.integrations.phoneFormat')}
          options={[
            { value: 'intl', label: '8801712345678' },
            { value: 'e164', label: '+8801712345678' },
            { value: 'local', label: '01712345678' },
          ]}
        />
        <Field form={form} name="countryCode" label={t('admin.integrations.countryCode')}>
          {(field) => <Input {...field} inputMode="numeric" />}
        </Field>
        <Field form={form} name="sender" label={t('admin.integrations.sender')}>
          {(field) => <Input {...field} />}
        </Field>
      </div>

      <fieldset className="flex flex-col gap-3 rounded-card border p-3">
        <legend className="px-1 text-sm font-semibold">{t('admin.integrations.success')}</legend>
        <Field
          form={form}
          name="successStatuses"
          label={t('admin.integrations.statuses')}
          hint={t('admin.integrations.statusesHint')}
        >
          {(field) => <Input {...field} inputMode="numeric" />}
        </Field>
        <Field form={form} name="bodyContains" label={t('admin.integrations.bodyContains')}>
          {(field) => <Input {...field} />}
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field
            form={form}
            name="jsonPath"
            label={t('admin.integrations.jsonPath')}
            hint={t('admin.integrations.jsonPathHint')}
          >
            {(field) => <Input {...field} className="font-mono" />}
          </Field>
          <Field form={form} name="jsonEquals" label={t('admin.integrations.jsonEquals')}>
            {(field) => <Input {...field} className="font-mono" />}
          </Field>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field form={form} name="messageIdPath" label={t('admin.integrations.messageIdPath')}>
            {(field) => <Input {...field} className="font-mono" />}
          </Field>
          <Field form={form} name="messageIdRegex" label={t('admin.integrations.messageIdRegex')}>
            {(field) => <Input {...field} className="font-mono" />}
          </Field>
        </div>
      </fieldset>

      <details className="rounded-card border p-3">
        <summary className="cursor-pointer text-sm font-medium">
          {t('admin.integrations.advanced')}
        </summary>
        <div className="mt-3 flex flex-col gap-3">
          <SelectField
            form={form}
            name="unicodeMode"
            label={t('admin.integrations.unicode')}
            options={[
              { value: 'never', label: t('admin.integrations.unicodeNever') },
              { value: 'auto', label: t('admin.integrations.unicodeAuto') },
              { value: 'always', label: t('admin.integrations.unicodeAlways') },
            ]}
          />
          {unicodeMode !== 'never' ? (
            <PairsEditor
              form={form}
              name="unicodeParams"
              label={t('admin.integrations.unicodeParams')}
            />
          ) : null}
          <div className="grid gap-3 sm:grid-cols-2">
            <Field form={form} name="timeoutMs" label={t('admin.integrations.timeout')}>
              {(field) => <Input {...field} inputMode="numeric" />}
            </Field>
            <Field form={form} name="maxParts" label={t('admin.integrations.maxParts')}>
              {(field) => <Input {...field} inputMode="numeric" />}
            </Field>
          </div>
        </div>
      </details>
      <CheckboxField form={form} name="enabled" label={t('admin.integrations.enabledHint')} />
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onDone}>
          {t('security.cancel')}
        </Button>
        <Button type="submit" disabled={pending}>
          {pending ? t('admin.saving') : t('admin.save')}
        </Button>
      </DialogFooter>
    </form>
  );
}

type PairsName = 'query' | 'body' | 'headers' | 'unicodeParams';

function PairsEditor({
  form,
  name,
  label,
}: {
  form: UseFormReturn<z.input<typeof SmsSchema>, unknown, unknown>;
  name: PairsName;
  label: string;
}) {
  const { t } = useI18n();
  const { fields, append, remove } = useFieldArray({ control: form.control, name });
  const base = useId();
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="text-sm font-medium">{label}</legend>
      {fields.map((f, i) => (
        <div key={f.id} className="grid grid-cols-[1fr_2fr_auto] items-center gap-2">
          <Input
            aria-label={t('admin.integrations.pairKey', { n: i + 1, list: label })}
            className="font-mono"
            spellCheck={false}
            {...form.register(`${name}.${i}.key` as const)}
          />
          <Input
            id={`${base}-${i}`}
            aria-label={t('admin.integrations.pairValue', { n: i + 1, list: label })}
            className="font-mono"
            spellCheck={false}
            {...form.register(`${name}.${i}.value` as const)}
          />
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label={t('admin.integrations.pairRemove', { n: i + 1, list: label })}
            onClick={() => remove(i)}
          >
            <CloseIcon size={16} />
          </Button>
        </div>
      ))}
      <div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => append({ key: '', value: '' } satisfies Pair)}
        >
          {t('admin.integrations.pairAdd')}
        </Button>
      </div>
    </fieldset>
  );
}

// ------------------------------------------------------------------ test send

function TestDialog({ provider, onDone }: { provider: ProviderView; onDone: () => void }) {
  const { t } = useI18n();
  const test = useTestProvider();
  const [to, setTo] = useState('');
  const [result, setResult] = useState<TestProviderResponse | null>(null);
  const id = useId();
  return (
    <>
      <DialogHeader>
        <DialogTitle>{t('admin.integrations.testTitle', { name: provider.name })}</DialogTitle>
        <DialogDescription>
          {provider.channel === 'email'
            ? t('admin.integrations.testEmailDescription')
            : t('admin.integrations.testSmsDescription')}
        </DialogDescription>
      </DialogHeader>
      <form
        noValidate
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          test.mutate(
            { id: provider.id, to },
            { onSuccess: setResult, onError: () => setResult(null) },
          );
        }}
      >
        <div className="flex flex-col gap-1.5">
          <label htmlFor={id} className="text-sm font-medium">
            {provider.channel === 'email'
              ? t('admin.integrations.testTo')
              : t('admin.integrations.testPhone')}
          </label>
          <Input
            id={id}
            value={to}
            type={provider.channel === 'email' ? 'email' : 'tel'}
            inputMode={provider.channel === 'email' ? 'email' : 'tel'}
            onChange={(e) => setTo(e.target.value)}
            autoComplete="off"
          />
        </div>
        <ErrorAlert error={test.error} />
        {result ? (
          <div aria-live="polite" className="flex flex-col gap-2">
            <InlineAlert tone={result.ok ? 'success' : 'danger'}>
              {result.ok
                ? t('admin.integrations.testOk', { ms: result.durationMs })
                : t('admin.integrations.testFailed', { error: result.error ?? '' })}
            </InlineAlert>
            {result.response ? (
              <pre className="max-h-40 overflow-auto rounded-card bg-muted p-2 text-xs break-all whitespace-pre-wrap">
                {result.status !== null ? `HTTP ${result.status}\n` : ''}
                {result.response}
              </pre>
            ) : null}
          </div>
        ) : null}
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onDone}>
            {t('shell.nav.close')}
          </Button>
          <Button type="submit" disabled={test.isPending || to.trim().length < 3}>
            {test.isPending ? t('admin.integrations.testing') : t('admin.integrations.testSend')}
          </Button>
        </DialogFooter>
      </form>
    </>
  );
}
