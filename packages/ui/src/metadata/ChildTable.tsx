'use client';
// Child table (03 §4 `table`, §6 `childTable`): editable rows of a child entity, each cell the
// field's own control; add/remove rows; errors per cell (`lines[2].amount`).
import { type EntityDefinition, type FieldDefinition, resolveText } from '@nexus/core-metadata';
import type { Locale } from '@nexus/i18n';
import { PlusIcon, TrashIcon } from '@nexus/icons';

import { Button } from '../primitives/button.js';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '../primitives/table.js';
import { FieldDisplay, FieldInput } from './FieldInput.js';
import type { LookupOption, MetadataFormLabels } from './types.js';

export interface ChildTableProps {
  fieldKey: string;
  entity: EntityDefinition;
  /** Column field keys; empty = every field of the child except the parent link. */
  columns: string[];
  parentField: string;
  rows: Record<string, unknown>[];
  onChange: (rows: Record<string, unknown>[]) => void;
  editable: boolean;
  locale: Locale;
  labels: MetadataFormLabels;
  errors: Record<string, string>;
  search?: ((entity: string, query: string) => Promise<LookupOption[]>) | undefined;
  titles?: Record<string, Record<string, string>>;
}

export function ChildTable({
  fieldKey,
  entity,
  columns,
  parentField,
  rows,
  onChange,
  editable,
  locale,
  labels,
  errors,
  search,
  titles,
}: ChildTableProps) {
  const fields: FieldDefinition[] = (columns.length ? columns : entity.fields.map((f) => f.key))
    .map((k) => entity.fields.find((f) => f.key === k))
    .filter(
      (f): f is FieldDefinition => Boolean(f) && f!.key !== parentField && f!.type !== 'table',
    );
  const update = (i: number, key: string, value: unknown) =>
    onChange(rows.map((r, j) => (j === i ? { ...r, [key]: value } : r)));
  return (
    <div className="flex flex-col gap-2">
      <div className="relative overflow-x-auto rounded-md border">
        <Table scrollLabel={resolveText(entity.labelPlural, locale)}>
          <TableHeader>
            <TableRow>
              <TableHead className="w-10">#</TableHead>
              {fields.map((f) => (
                <TableHead key={f.key}>
                  {resolveText(f.label, locale)}
                  {f.required === true ? (
                    <span aria-hidden className="text-danger">
                      {' '}
                      *
                    </span>
                  ) : null}
                </TableHead>
              ))}
              {editable ? <TableHead className="w-10" /> : null}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 ? (
              <TableRow>
                <TableCell
                  colSpan={fields.length + 2}
                  className="text-center text-sm text-muted-foreground"
                >
                  {labels.noRows}
                </TableCell>
              </TableRow>
            ) : null}
            {rows.map((row, i) => (
              <TableRow key={typeof row['id'] === 'string' ? row['id'] : `new-${i}`}>
                <TableCell className="text-muted-foreground tabular-nums">{i + 1}</TableCell>
                {fields.map((f) => {
                  const path = `${fieldKey}[${i}].${f.key}`;
                  const error = errors[path];
                  const computed = f.type === 'formula' || f.type === 'rollup';
                  // The API keys child-row titles as `<table field>.<lookup field>`.
                  const title = f.lookup
                    ? (titles?.[`${fieldKey}.${f.key}`]?.[String(row[f.key])] ??
                      titles?.[f.key]?.[String(row[f.key])] ??
                      null)
                    : null;
                  return (
                    <TableCell key={f.key} className="min-w-32 align-top">
                      {editable && !computed ? (
                        <FieldInput
                          field={f}
                          value={row[f.key] ?? null}
                          onChange={(v) => update(i, f.key, v)}
                          locale={locale}
                          labels={labels}
                          ariaLabel={`${resolveText(f.label, locale)} ${i + 1}`}
                          invalid={Boolean(error)}
                          lookupTitle={title}
                          search={
                            f.lookup && search ? (q) => search(f.lookup!.entity, q) : undefined
                          }
                        />
                      ) : (
                        <FieldDisplay
                          field={f}
                          value={row[f.key]}
                          locale={locale}
                          labels={labels}
                          lookupTitle={title}
                        />
                      )}
                      {error ? (
                        <p className="mt-1 text-xs font-medium text-danger">{error}</p>
                      ) : null}
                    </TableCell>
                  );
                })}
                {editable ? (
                  <TableCell>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label={`${labels.removeRow} ${i + 1}`}
                      onClick={() => onChange(rows.filter((_, j) => j !== i))}
                    >
                      <TrashIcon size={16} />
                    </Button>
                  </TableCell>
                ) : null}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      {editable ? (
        <div>
          <Button type="button" variant="outline" size="sm" onClick={() => onChange([...rows, {}])}>
            <PlusIcon size={16} />
            {labels.addRow}
          </Button>
        </div>
      ) : null}
      {errors[fieldKey] ? (
        <p className="text-xs font-medium text-danger">{errors[fieldKey]}</p>
      ) : null}
    </div>
  );
}
