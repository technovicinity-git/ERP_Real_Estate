'use client';
// One field's control by type (03 §4), and its read-only display. Values stay in API form:
// money/decimal/percent as exact strings, dates `YYYY-MM-DD`, ints numbers, lookups ids.
import { type FieldDefinition, resolveText } from '@nexus/core-metadata';
import type { Locale } from '@nexus/i18n';
import type { ReactNode } from 'react';

import { MoneyText } from '../composites/MoneyText.js';
import { isStatusTone, StatusBadge } from '../composites/StatusBadge.js';
import { Checkbox } from '../primitives/checkbox.js';
import { Input } from '../primitives/input.js';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../primitives/select.js';
import { Textarea } from '../primitives/textarea.js';
import { LookupInput } from './LookupInput.js';
import type { LookupOption, MetadataFormLabels } from './types.js';

export interface FieldInputProps {
  field: FieldDefinition;
  value: unknown;
  onChange: (value: unknown) => void;
  locale: Locale;
  labels: MetadataFormLabels;
  id?: string;
  disabled?: boolean;
  invalid?: boolean;
  describedBy?: string | undefined;
  /** For lookups: the current value's title and the search function. */
  lookupTitle?: string | null;
  search?: ((query: string) => Promise<LookupOption[]>) | undefined;
  /** Accessible name when no visible label is attached (grid cells). */
  ariaLabel?: string;
}

const NUMERIC = new Set(['decimal', 'money', 'percent']);
const TEXT_TYPES: Record<string, string> = { email: 'email', phone: 'tel', url: 'url' };

const text = (v: unknown) =>
  v === null || v === undefined
    ? ''
    : typeof v === 'string'
      ? v
      : typeof v === 'number' || typeof v === 'boolean'
        ? String(v)
        : JSON.stringify(v);

export function FieldInput(props: FieldInputProps) {
  const { field, value, onChange, locale, labels, id, disabled, invalid, describedBy, ariaLabel } =
    props;
  const aria = {
    id,
    'aria-invalid': invalid || undefined,
    'aria-describedby': describedBy,
    ...(ariaLabel ? { 'aria-label': ariaLabel } : {}),
  };
  switch (field.type) {
    case 'textarea':
    case 'richtext':
      return (
        <Textarea
          {...aria}
          disabled={disabled}
          value={text(value)}
          onChange={(e) => onChange(e.target.value)}
          rows={4}
        />
      );
    case 'int':
      return (
        <Input
          {...aria}
          disabled={disabled}
          inputMode="numeric"
          value={text(value)}
          onChange={(e) => {
            const raw = e.target.value.trim();
            onChange(raw === '' ? null : /^-?\d+$/.test(raw) ? Number(raw) : raw);
          }}
        />
      );
    case 'decimal':
    case 'money':
    case 'percent':
      return (
        <Input
          {...aria}
          disabled={disabled}
          inputMode="decimal"
          className="text-right tabular-nums"
          value={text(value)}
          onChange={(e) => onChange(e.target.value.trim() === '' ? null : e.target.value.trim())}
        />
      );
    case 'date':
      return (
        <Input
          {...aria}
          disabled={disabled}
          type="date"
          value={text(value)}
          onChange={(e) => onChange(e.target.value || null)}
        />
      );
    case 'datetime':
      return (
        <Input
          {...aria}
          disabled={disabled}
          type="datetime-local"
          value={typeof value === 'string' ? value.slice(0, 16) : ''}
          onChange={(e) => onChange(e.target.value ? new Date(e.target.value).toISOString() : null)}
        />
      );
    case 'time':
      return (
        <Input
          {...aria}
          disabled={disabled}
          type="time"
          value={text(value)}
          onChange={(e) => onChange(e.target.value || null)}
        />
      );
    case 'boolean':
      return (
        <div className="flex h-control items-center">
          <Checkbox
            {...aria}
            disabled={disabled}
            checked={value === true}
            onCheckedChange={(c) => onChange(c === true)}
          />
        </div>
      );
    case 'select':
      return (
        <Select
          disabled={disabled}
          value={typeof value === 'string' ? value : ''}
          onValueChange={(v) => onChange(v || null)}
        >
          <SelectTrigger {...aria}>
            <SelectValue placeholder={labels.selectPlaceholder} />
          </SelectTrigger>
          <SelectContent>
            {(field.options ?? []).map((o) => (
              <SelectItem key={o.value} value={o.value}>
                {resolveText(o.label, locale)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      );
    case 'multiselect': {
      const chosen = Array.isArray(value) ? (value as string[]) : [];
      return (
        <fieldset {...aria} className="flex flex-wrap gap-3" disabled={disabled}>
          {(field.options ?? []).map((o) => (
            <label key={o.value} className="flex items-center gap-2 text-sm">
              <Checkbox
                checked={chosen.includes(o.value)}
                onCheckedChange={(c) =>
                  onChange(c ? [...chosen, o.value] : chosen.filter((x) => x !== o.value))
                }
              />
              {resolveText(o.label, locale)}
            </label>
          ))}
        </fieldset>
      );
    }
    case 'lookup':
      return props.search ? (
        <LookupInput
          {...(id ? { id } : {})}
          value={typeof value === 'string' ? value : null}
          title={props.lookupTitle ?? null}
          search={props.search}
          onChange={(v) => onChange(v)}
          labels={labels}
          disabled={disabled ?? false}
          invalid={invalid ?? false}
          describedBy={describedBy}
        />
      ) : (
        <Input {...aria} disabled value={props.lookupTitle ?? text(value)} readOnly />
      );
    case 'json':
      return (
        <Textarea
          {...aria}
          disabled={disabled}
          rows={4}
          className="font-mono text-xs"
          defaultValue={value === null || value === undefined ? '' : JSON.stringify(value, null, 2)}
          onBlur={(e) => {
            try {
              onChange(e.target.value.trim() ? JSON.parse(e.target.value) : null);
            } catch {
              onChange(e.target.value);
            }
          }}
        />
      );
    case 'formula':
    case 'rollup':
      return <FieldDisplay field={field} value={value} locale={locale} labels={labels} />;
    case 'text':
    case 'email':
    case 'phone':
    case 'url':
    case 'nid':
      return (
        <Input
          {...aria}
          disabled={disabled}
          type={TEXT_TYPES[field.type] ?? 'text'}
          value={text(value)}
          maxLength={field.validation?.maxLength}
          onChange={(e) => onChange(e.target.value)}
        />
      );
    default:
      // Files, signatures, geo: coded widgets (registered components) handle them.
      return <p className="text-sm text-muted-foreground">{labels.unsupported}</p>;
  }
}

/** Read-only display of a value (view mode, read/mask access, computed fields). */
export function FieldDisplay({
  field,
  value,
  locale,
  labels,
  lookupTitle,
}: {
  field: FieldDefinition;
  value: unknown;
  locale: Locale;
  labels: MetadataFormLabels;
  lookupTitle?: string | null;
}): ReactNode {
  if (value === null || value === undefined || value === '')
    return <span className="text-muted-foreground">—</span>;
  if (field.type === 'boolean') return <span>{value === true ? labels.yes : labels.no}</span>;
  if (field.type === 'select') {
    const option = field.options?.find((o) => o.value === value);
    if (!option) return <span>{text(value)}</span>;
    const label = resolveText(option.label, locale);
    return option.color && isStatusTone(option.color) ? (
      <StatusBadge tone={option.color}>{label}</StatusBadge>
    ) : (
      <span>{label}</span>
    );
  }
  if (field.type === 'multiselect' && Array.isArray(value)) {
    return (
      <span>
        {value
          .map((v) =>
            resolveText(
              field.options?.find((o) => o.value === v)?.label ?? { en: String(v) },
              locale,
            ),
          )
          .join(', ')}
      </span>
    );
  }
  if (field.type === 'lookup') return <span>{lookupTitle ?? text(value)}</span>;
  if (
    (field.type === 'money' ||
      ((field.type === 'formula' || field.type === 'rollup') &&
        /^-?\d+(\.\d+)?$/.test(text(value)))) &&
    typeof value === 'string'
  ) {
    return <MoneyText amount={value} locale={locale} />;
  }
  if (NUMERIC.has(field.type)) return <span className="tabular-nums">{text(value)}</span>;
  return <span className="break-words whitespace-pre-wrap">{text(value)}</span>;
}
