// Running a report (P2-15) for the API (a user: row scope + field access) and for scheduled
// reports (the worker: company scope). Compiles with @nexus/core-report, executes in the given
// transaction, applies field access per column (hidden columns dropped, masked values masked)
// and returns JSON-safe rows (money as exact strings, dates as YYYY-MM-DD).
import type { ScopePredicate } from '@nexus/contracts';
import type { ReportDefinition } from '@nexus/core-metadata';
import { compileReport, type ReportColumn } from '@nexus/core-report';
import type { Transaction } from '@nexus/db';

import type { EntityModels } from '../entity-model.js';

export type FieldLevel = 'hidden' | 'mask' | 'read' | 'edit';

export interface ReportRunInput {
  tx: Transaction;
  models: EntityModels;
  report: ReportDefinition;
  tenantId: string;
  companyIds: readonly string[];
  scope?: ScopePredicate;
  params: Record<string, unknown>;
  today: string;
  limit: number;
  /** Field access of the caller; absent = everything (system runs). */
  fieldLevel?: (permissionsKey: string, field: string) => FieldLevel;
  mask?: (value: unknown) => unknown;
}

export interface ReportResult {
  columns: ReportColumn[];
  rows: Record<string, unknown>[];
  truncated: boolean;
}

const pad = (n: number) => String(n).padStart(2, '0');

function jsonValue(v: unknown, format: string | null): unknown {
  if (v instanceof Date) {
    // node-postgres parses DATE as local midnight; timestamps keep their instant.
    return format === 'date'
      ? `${v.getFullYear()}-${pad(v.getMonth() + 1)}-${pad(v.getDate())}`
      : v.toISOString();
  }
  if (typeof v === 'bigint') return v.toString();
  return v;
}

export async function runReport(input: ReportRunInput): Promise<ReportResult> {
  const compiled = compileReport(input.report, {
    entity: (key) => input.models.metadata.entities.find((e) => e.key === key),
    tenantId: input.tenantId,
    companyIds: input.companyIds,
    ...(input.scope ? { scope: input.scope } : {}),
    params: input.params,
    today: input.today,
    limit: input.limit + 1,
  });
  const result = await input.tx.execute<Record<string, unknown>>(compiled.sql);
  const truncated = result.rows.length > input.limit;
  const levels = compiled.columns.map((c) =>
    c.source && input.fieldLevel
      ? input.fieldLevel(
          c.source.permissionsKey,
          c.source.storage === 'cf' ? `cf.${c.source.field}` : c.source.field,
        )
      : 'read',
  );
  const columns = compiled.columns.filter((_, i) => levels[i] !== 'hidden');
  const rows = result.rows.slice(0, input.limit).map((row) => {
    const out: Record<string, unknown> = {};
    compiled.columns.forEach((c, i) => {
      if (levels[i] === 'hidden') return;
      const v = jsonValue(row[c.key], c.format ?? null);
      out[c.key] = levels[i] === 'mask' && input.mask ? input.mask(v) : v;
    });
    return out;
  });
  return { columns, rows, truncated };
}
