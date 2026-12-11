// Contracts of the metadata runtime (P2-07..P2-17): generic entity API, meta API and saved views,
// client settings, workflow, print and jobs, reports and schedules, dashboards, imports.
import { describe, expect, it } from 'vitest';

import {
  ApprovalsQuerySchema,
  CreateReportScheduleRequestSchema,
  CreateSavedViewRequestSchema,
  DashboardQuerySchema,
  EntityExportQuerySchema,
  EntityImportPreviewResponseSchema,
  EntityImportRequestSchema,
  EntityImportResultSchema,
  EntityKeyParam,
  EntityListQuerySchema,
  EntityRecordSchema,
  EntityUpdateRequestSchema,
  EntityVersionQuerySchema,
  JobViewSchema,
  LookupQuerySchema,
  PrintRequestSchema,
  PrintTemplatesQuerySchema,
  RunReportRequestSchema,
  TransitionRequestSchema,
  UpdateReportScheduleRequestSchema,
  UpdateSavedViewRequestSchema,
  UpdateSettingRequestSchema,
} from '../../src/index.js';

const ID = '0190f5a2-0000-7000-8000-000000000001';

describe('generic entity API', () => {
  it('accepts module.entity keys only', () => {
    expect(EntityKeyParam.safeParse('real_estate.unit').success).toBe(true);
    expect(EntityKeyParam.safeParse('x.site_visit').success).toBe(true);
    for (const bad of ['unit', 'Real.unit', 'x.site-visit', 'x.unit;drop', '']) {
      expect(EntityKeyParam.safeParse(bad).success, bad).toBe(false);
    }
  });

  it('parses list queries: paging defaults, filter JSON, sort, includeDeleted', () => {
    const q = EntityListQuerySchema.parse({
      page: '2',
      filter: JSON.stringify({ field: 'status', op: 'eq', value: 'available' }),
      sort: '-price,code',
      includeDeleted: 'true',
    });
    expect(q.page).toBe(2);
    expect(q.pageSize).toBeGreaterThan(0);
    expect(q.filter).toEqual({ field: 'status', op: 'eq', value: 'available' });
    expect(q.includeDeleted).toBe(true);
    expect(EntityListQuerySchema.parse({ includeDeleted: 'false' }).includeDeleted).toBe(false);
  });

  it('rejects a malformed filter with a readable message', () => {
    const r = EntityListQuerySchema.safeParse({ filter: '{not json' });
    expect(r.success).toBe(false);
    expect(r.error!.issues[0]!.message.length).toBeGreaterThan(0);
    expect(EntityListQuerySchema.safeParse({ pageSize: '1000' }).success).toBe(false);
  });

  it('keeps record fields open but requires id and version', () => {
    expect(EntityRecordSchema.parse({ id: ID, version: 1, price: '125000.50' })).toMatchObject({
      price: '125000.50',
    });
    expect(EntityRecordSchema.safeParse({ id: ID }).success).toBe(false);
    expect(EntityUpdateRequestSchema.safeParse({ price: '1.00' }).success).toBe(false);
    expect(EntityVersionQuerySchema.parse({ version: '3' }).version).toBe(3);
    expect(LookupQuerySchema.parse({ q: '  green ' })).toEqual({ q: 'green', limit: 20 });
    expect(LookupQuerySchema.safeParse({ limit: '51' }).success).toBe(false);
  });
});

describe('import', () => {
  it('maps headers to snake_case field keys', () => {
    expect(
      EntityImportRequestSchema.parse({ fileId: ID, mapping: { 'Visitor name': 'visitor' } })
        .mapping,
    ).toEqual({ 'Visitor name': 'visitor' });
    expect(
      EntityImportRequestSchema.safeParse({ fileId: ID, mapping: { Phone: 'Phone; drop' } })
        .success,
    ).toBe(false);
    expect(EntityImportRequestSchema.safeParse({ fileId: 'x', mapping: {} }).success).toBe(false);
  });

  it('describes a preview and a result', () => {
    const preview = EntityImportPreviewResponseSchema.parse({
      headers: ['Visitor'],
      sample: [['Rahim']],
      totalRows: 1,
      suggested: { Visitor: 'visitor' },
      fields: [
        { key: 'visitor', label: { en: 'Visitor', bn: 'দর্শনার্থী' }, type: 'text', required: true },
      ],
    });
    expect(preview.fields[0]!.required).toBe(true);
    expect(
      EntityImportResultSchema.parse({ total: 10_000, imported: 9_900, failed: 100 }).failed,
    ).toBe(100);
  });
});

describe('meta, saved views, settings', () => {
  it('validates saved views', () => {
    const created = CreateSavedViewRequestSchema.parse({
      entity: 'real_estate.unit',
      name: ' Available ',
      definition: {
        columns: ['code', 'cf.facing'],
        sort: [{ field: 'price', dir: 'desc' }],
        pageSize: 50,
      },
    });
    expect(created).toMatchObject({ name: 'Available', isDefault: false });
    expect(
      CreateSavedViewRequestSchema.safeParse({ entity: 'unit', name: 'x', definition: {} }).success,
    ).toBe(false);
    expect(
      CreateSavedViewRequestSchema.safeParse({
        entity: 'a.b',
        name: 'x',
        definition: { pageSize: 5000 },
      }).success,
    ).toBe(false);
    expect(UpdateSavedViewRequestSchema.safeParse({ name: 'x' }).success).toBe(false);
  });

  it('takes any setting value (checked against the setting) with an optional lock', () => {
    expect(UpdateSettingRequestSchema.parse({ value: 3, version: 2 })).toEqual({
      value: 3,
      version: 2,
    });
    expect(UpdateSettingRequestSchema.safeParse({ value: 3, version: 0 }).success).toBe(false);
  });
});

describe('workflow, print, jobs', () => {
  it('validates transitions and approval lists', () => {
    expect(TransitionRequestSchema.parse({ transition: 'submit', comment: '  ok ' }).comment).toBe(
      'ok',
    );
    expect(TransitionRequestSchema.safeParse({ transition: 'Submit!' }).success).toBe(false);
    expect(ApprovalsQuerySchema.parse({}).status).toBe('pending');
    expect(ApprovalsQuerySchema.safeParse({ status: 'all' }).success).toBe(false);
  });

  it('validates print requests and job views', () => {
    expect(PrintTemplatesQuerySchema.safeParse({ entity: 'x.site_visit' }).success).toBe(true);
    expect(
      PrintRequestSchema.safeParse({
        template: 'site_visit.receipt',
        entity: 'x.site_visit',
        recordId: ID,
        locale: 'bn',
      }).success,
    ).toBe(true);
    expect(
      PrintRequestSchema.safeParse({ template: '../x', entity: 'x.site_visit', recordId: ID })
        .success,
    ).toBe(false);
    const job = JobViewSchema.parse({
      id: ID,
      kind: 'import',
      status: 'running',
      progress: 40,
      resultFileId: null,
      result: null,
      error: null,
      createdAt: '2026-12-05T00:00:00.000Z',
      finishedAt: null,
    });
    expect(job.kind).toBe('import');
  });
});

describe('reports and dashboards', () => {
  it('defaults report runs to JSON', () => {
    expect(RunReportRequestSchema.parse({})).toEqual({ params: {}, format: 'json' });
    expect(RunReportRequestSchema.safeParse({ format: 'docx' }).success).toBe(false);
  });

  it('validates schedules', () => {
    const s = CreateReportScheduleRequestSchema.parse({
      name: 'Monday',
      cron: '0 8 * * 1',
      recipients: ['md@example.com'],
    });
    expect(s).toMatchObject({ format: 'xlsx', active: true, params: {} });
    expect(
      CreateReportScheduleRequestSchema.safeParse({ name: 'x', cron: '* * * * *', recipients: [] })
        .success,
    ).toBe(false);
    expect(
      CreateReportScheduleRequestSchema.safeParse({
        name: 'x',
        cron: '* * * * *',
        recipients: ['not-mail'],
      }).success,
    ).toBe(false);
    expect(UpdateReportScheduleRequestSchema.safeParse({ active: false }).success).toBe(false);
    expect(UpdateReportScheduleRequestSchema.parse({ version: 1, active: false }).active).toBe(
      false,
    );
  });

  it('parses export and dashboard queries', () => {
    expect(EntityExportQuerySchema.parse({}).format).toBe('xlsx');
    expect(EntityExportQuerySchema.safeParse({ format: 'pdf' }).success).toBe(false);
    expect(DashboardQuerySchema.parse({ from: '2026-12-01', to: '2026-12-31' })).toEqual({
      from: '2026-12-01',
      to: '2026-12-31',
    });
    expect(DashboardQuerySchema.safeParse({ from: '2026-13-01' }).success).toBe(false);
  });
});
