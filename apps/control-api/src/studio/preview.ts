// Studio previews on SAMPLE data (docs/04 §3.1 (9–10), P3-11). The control plane never reads a
// client's records: print templates render with the runtime's Handlebars pipeline (HTML — the
// worker turns the same HTML into a PDF with Chromium at the client) and reports run in memory
// with the same semantics as the SQL compiler. The compiled SQL is shown read-only to holders of
// `studio.advanced.view` so performance can be discussed without free SQL in Studio.
import type {
  PrintPreviewResponse,
  ReportPreviewResponse,
  TemplateIssue,
} from '@nexus/control-contracts';
import {
  type EffectiveMetadata,
  type EntityDefinition,
  PrintTemplateSchema,
  ReportDefinitionSchema,
  sampleRecords,
} from '@nexus/core-metadata';
import { lintTemplate, paperSize, PrintTemplateError, renderPrint } from '@nexus/core-print';
import { compileReport, previewReport, ReportError } from '@nexus/core-report';
import { PgDialect } from 'drizzle-orm/pg-core';

const SAMPLE_TENANT = '00000000-0000-4000-8000-000000000001';
const SAMPLE_COMPANY = '00000000-0000-4000-8000-000000000002';
const TODAY = '2026-12-05';

/** Names a print template of `entity` may read (its fields and child tables). */
export function printRoots(md: EffectiveMetadata, entityKey: string): string[] {
  const e = md.entities.find((x) => x.key === entityKey);
  return e ? e.fields.map((f) => f.key) : [];
}

const entityOf = (md: EffectiveMetadata) => (key: string) => md.entities.find((e) => e.key === key);

const show = (v: unknown): string =>
  v === undefined || v === null
    ? ''
    : typeof v === 'string'
      ? v
      : typeof v === 'number' || typeof v === 'boolean'
        ? String(v)
        : JSON.stringify(v);

export function printPreview(
  md: EffectiveMetadata,
  input: { template: unknown; locale: 'en' | 'bn'; sample: number },
  company: { name: string },
): PrintPreviewResponse {
  const parsed = PrintTemplateSchema.safeParse(input.template);
  if (!parsed.success) {
    return {
      html: null,
      issues: parsed.error.issues.map((i) => ({
        level: 'error',
        part: i.path[0] === 'header' || i.path[0] === 'footer' ? i.path[0] : 'html',
        line: 1,
        column: 1,
        code: 'schema',
        message: `${i.path.join('.')}: ${i.message}`,
      })),
      paper: { widthMm: 210, heightMm: 297 },
      variables: [],
    };
  }
  const template = parsed.data;
  const [widthMm, heightMm] = paperSize(template);
  const entity = entityOf(md)(template.entity);
  if (!entity) {
    return {
      html: null,
      issues: [
        {
          level: 'error',
          part: 'html',
          line: 1,
          column: 1,
          code: 'entity',
          message: `No entity "${template.entity}"`,
        },
      ],
      paper: { widthMm, heightMm },
      variables: [],
    };
  }
  const record = sampleRecords(entity, 5)[input.sample] ?? {};
  const children: Record<string, Record<string, unknown>[]> = {};
  const titles: Record<string, Record<string, string>> = {};
  for (const f of entity.fields) {
    if (f.type === 'table' && f.table) {
      const child = entityOf(md)(f.table.entity);
      if (child) children[f.key] = sampleRecords(child, 3);
    }
    if (f.lookup) {
      const target = entityOf(md)(f.lookup.entity);
      if (target) {
        titles[f.key] = Object.fromEntries(
          sampleRecords(target, 3).map((r) => [String(r['id']), show(r[target.titleField])]),
        );
      }
    }
  }
  const issues: TemplateIssue[] = lintTemplate(template, { roots: printRoots(md, entity.key) });
  const variables = [
    ...entity.fields.map((f) => ({ path: f.key, type: f.type, sample: show(record[f.key]) })),
    { path: 'company.name', type: 'text', sample: company.name },
    { path: 'today', type: 'date', sample: TODAY },
  ];
  const paper = { widthMm, heightMm };
  if (issues.some((i) => i.level === 'error')) return { html: null, issues, paper, variables };
  const translations = Object.fromEntries(
    md.translations.filter((t) => t.locale === input.locale).map((t) => [t.key, t.text]),
  );
  try {
    const out = renderPrint(
      template,
      {
        record,
        children,
        titles,
        company: { name: company.name },
        user: { name: 'Sample User' },
        today: TODAY,
      },
      { locale: input.locale, translations },
    );
    return { html: out.html, issues, paper, variables };
  } catch (error) {
    if (!(error instanceof PrintTemplateError)) throw error;
    return {
      html: null,
      issues: [
        ...issues,
        {
          level: 'error',
          part: 'html',
          line: 1,
          column: 1,
          code: 'render',
          message: error.message,
        },
      ],
      paper,
      variables,
    };
  }
}

export function reportPreview(
  md: EffectiveMetadata,
  input: { report: unknown; params: Record<string, unknown> },
  advanced: boolean,
): ReportPreviewResponse {
  const parsed = ReportDefinitionSchema.safeParse(input.report);
  const empty = { columns: [], rows: [], totals: {}, truncated: false, sql: null };
  if (!parsed.success) {
    return {
      ...empty,
      errors: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    };
  }
  const def = parsed.data;
  const entity = entityOf(md);
  const samples = new Map<string, Record<string, unknown>[]>();
  const rows = (key: string) => {
    let list = samples.get(key);
    if (!list) {
      const e: EntityDefinition | undefined = entity(key);
      const source = 'entity' in def.source && def.source.entity === key;
      list = e ? sampleRecords(e, source ? 25 : 5) : [];
      samples.set(key, list);
    }
    return list;
  };
  let sql: string | null = null;
  if (advanced && 'entity' in def.source) {
    try {
      const compiled = compileReport(def, {
        entity,
        tenantId: SAMPLE_TENANT,
        companyIds: [SAMPLE_COMPANY],
        params: input.params,
        today: TODAY,
        limit: 200,
      });
      const q = new PgDialect().sqlToQuery(compiled.sql);
      sql = `${q.sql}\n-- params: ${JSON.stringify(q.params)}`;
    } catch (error) {
      if (!(error instanceof ReportError)) throw error;
    }
  }
  try {
    const result = previewReport(def, { entity, rows, params: input.params, limit: 200 });
    return { ...result, sql, errors: [] };
  } catch (error) {
    if (!(error instanceof ReportError)) throw error;
    return {
      ...empty,
      sql,
      errors: error.details.map((d) => ({ path: d.path, message: d.message })),
      columns: def.columns.map((c) => ({ key: c.key, label: c.label, format: c.format ?? null })),
    };
  }
}
