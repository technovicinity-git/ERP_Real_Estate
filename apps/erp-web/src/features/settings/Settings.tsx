'use client';
// The client's platform settings (P2-08/P2-11): per module, every setting with the value in
// force and where it comes from (default / vendor package / the company), typed controls with
// their limits, "use default", and optional features (feature flags). Vendor-locked and
// read-only settings are shown but can't change. Every save is checked and audited by the API.
import { isApiError, useSettings, useUpdateSetting } from '@nexus/api-client';
import type { FeatureFlagItem, SettingItem } from '@nexus/contracts';
import { resolveText } from '@nexus/core-metadata';
import { useI18n } from '@nexus/i18n/react';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Checkbox,
  EmptyState,
  Input,
  PageHeader,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  toast,
} from '@nexus/ui';
import { useId, useState } from 'react';

import { QueryState } from '../admin/common';

export function Settings() {
  const { t, locale } = useI18n();
  const settings = useSettings();
  return (
    <div className="flex flex-col gap-4">
      <PageHeader title={t('admin.settings.title')} description={t('admin.settings.description')} />
      <QueryState
        isPending={settings.isPending}
        error={settings.error}
        onRetry={() => void settings.refetch()}
      >
        {settings.data && settings.data.modules.length === 0 ? (
          <EmptyState title={t('admin.settings.empty')} />
        ) : null}
        {settings.data?.modules.map((m) => (
          <Card key={m.key}>
            <CardHeader>
              <CardTitle>
                <h2>{resolveText(m.label, locale)}</h2>
              </CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col divide-y">
              {m.settings.map((s) => (
                <SettingRow key={s.key} item={s} />
              ))}
              {m.flags.length ? (
                <div className="flex flex-col gap-2 pt-4">
                  <h3 className="text-sm font-semibold text-muted-foreground">
                    {t('admin.settings.flags')}
                  </h3>
                  {m.flags.map((f) => (
                    <FlagRow key={f.key} item={f} />
                  ))}
                </div>
              ) : null}
            </CardContent>
          </Card>
        ))}
      </QueryState>
    </div>
  );
}

function SourceBadge({ source }: { source: SettingItem['source'] }) {
  const { t } = useI18n();
  const key = {
    default: 'admin.settings.source.default',
    package: 'admin.settings.source.package',
    client: 'admin.settings.source.client',
  } as const;
  return <Badge variant={source === 'client' ? 'default' : 'secondary'}>{t(key[source])}</Badge>;
}

function SettingRow({ item }: { item: SettingItem }) {
  const { t, locale } = useI18n();
  const update = useUpdateSetting();
  const id = useId();
  const [value, setValue] = useState<unknown>(item.value);
  const [error, setError] = useState<string | null>(null);
  const dirty = JSON.stringify(value) !== JSON.stringify(item.value);
  const disabled = !item.editable;
  const run = (next: unknown) =>
    update.mutate(
      { key: item.key, value: next, version: item.version },
      {
        onSuccess: () => {
          setError(null);
          toast.success(t('admin.settings.saved'));
        },
        onError: (e) => setError(isApiError(e) ? e.message : t('errors.network')),
      },
    );
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const describedBy = [error ? errorId : null, hintId].filter(Boolean).join(' ');
  const control = (() => {
    switch (item.type) {
      case 'boolean':
        return (
          <Checkbox
            id={id}
            aria-describedby={describedBy}
            disabled={disabled}
            checked={value === true}
            onCheckedChange={(c) => setValue(c === true)}
          />
        );
      case 'select':
        return (
          <Select
            disabled={disabled}
            value={typeof value === 'string' ? value : ''}
            onValueChange={setValue}
          >
            <SelectTrigger id={id} aria-describedby={describedBy} className="w-64">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {(item.options ?? []).map((o) => (
                <SelectItem key={o.value} value={o.value}>
                  {resolveText(o.label, locale)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        );
      default: {
        const numeric = ['int', 'decimal', 'money', 'percent'].includes(item.type);
        return (
          <Input
            id={id}
            aria-describedby={describedBy}
            aria-invalid={error ? true : undefined}
            disabled={disabled}
            className="w-64"
            type={item.type === 'date' ? 'date' : 'text'}
            inputMode={numeric ? 'decimal' : undefined}
            value={
              value === null || value === undefined
                ? ''
                : typeof value === 'string'
                  ? value
                  : JSON.stringify(value)
            }
            onChange={(e) => {
              const raw = e.target.value;
              setValue(
                item.type === 'int' && /^-?\d+$/.test(raw)
                  ? Number(raw)
                  : item.type === 'percent' && /^-?\d+(\.\d+)?$/.test(raw)
                    ? Number(raw)
                    : raw,
              );
            }}
          />
        );
      }
    }
  })();
  return (
    <div className="flex flex-col gap-2 py-4 first:pt-0 md:flex-row md:items-start md:justify-between">
      <div className="flex flex-col gap-1 md:max-w-md">
        <label htmlFor={id} className="text-sm font-medium">
          {resolveText(item.label, locale)}
        </label>
        <p id={hintId} className="text-xs text-muted-foreground">
          {item.help ? `${resolveText(item.help, locale)} ` : ''}
          {item.min !== undefined && item.max !== undefined
            ? t('admin.settings.range', { min: item.min, max: item.max })
            : ''}
        </p>
        <div className="flex flex-wrap gap-1">
          <SourceBadge source={item.source} />
          {item.vendorLocked ? (
            <Badge variant="outline">{t('admin.settings.vendorLocked')}</Badge>
          ) : null}
          {item.readonly ? <Badge variant="outline">{t('admin.settings.readonly')}</Badge> : null}
        </div>
      </div>
      <div className="flex flex-col gap-2 md:items-end">
        <div className="flex items-center gap-2">
          {control}
          {item.editable ? (
            <Button
              type="button"
              size="sm"
              disabled={!dirty || update.isPending}
              onClick={() => run(value)}
            >
              {t('admin.settings.save')}
            </Button>
          ) : null}
        </div>
        {item.editable && item.source === 'client' ? (
          <Button
            type="button"
            size="sm"
            variant="link"
            onClick={() => {
              setValue(item.default);
              run(null);
            }}
          >
            {t('admin.settings.reset')}
          </Button>
        ) : null}
        {error ? (
          <p id={errorId} className="text-xs font-medium text-danger">
            {error}
          </p>
        ) : null}
      </div>
    </div>
  );
}

function FlagRow({ item }: { item: FeatureFlagItem }) {
  const { t, locale } = useI18n();
  const update = useUpdateSetting();
  const id = useId();
  return (
    <div className="flex items-start gap-3">
      <Checkbox
        id={id}
        disabled={!item.editable || update.isPending}
        checked={item.value}
        onCheckedChange={(c) =>
          update.mutate(
            { key: `flag:${item.key}`, value: c === true, version: item.version },
            { onSuccess: () => toast.success(t('admin.settings.saved')) },
          )
        }
      />
      <div className="flex flex-col gap-1">
        <label htmlFor={id} className="text-sm font-medium">
          {resolveText(item.label, locale)}
        </label>
        {item.description ? (
          <p className="text-xs text-muted-foreground">{resolveText(item.description, locale)}</p>
        ) : null}
        <div>
          <SourceBadge source={item.source} />
        </div>
      </div>
    </div>
  );
}
