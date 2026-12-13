// Reports (docs/03 §12, 07 §4.5, P2-15). Access: `report.<key>`. Rows: the tenant, the request's
// company and the user's row scope on the base entity (its `read` key — fail closed: no read
// grant, no rows) or, for a view that declares one, on its scope permission (P5-16); columns
// follow the user's field access (hidden → dropped, masked → masked).
// JSON for the screen, CSV/XLSX streamed back, PDF as a worker job. Also the generic list export
// (`/e/:entity/export`) and scheduled reports.
import { AppError, type Filter, parseFilterParam, SortParam, todayIn } from '@nexus/contracts';
import { fieldAccess, fieldLevel, maskValue, scopeFilter } from '@nexus/core-auth';
import { publish } from '@nexus/core-events';
import { isValidCron, type ReportDefinition, resolveText } from '@nexus/core-metadata';
import { type ExportColumn, ReportError, toCsv, toXlsx } from '@nexus/core-report';
import { defineRepository, reportSchedules } from '@nexus/db';
import { createJob, reportJobRequested, runReport } from '@nexus/engine';
import { asc } from 'drizzle-orm';
import type { Request } from 'express';

import type { EntityService } from '../entities/service.js';
import { inTransaction } from '../repo-context.js';

const schedules = defineRepository({ table: reportSchedules, entity: 'rpt.schedule' });
const SCREEN_LIMIT = 5_000;
const EXPORT_LIMIT = 50_000;

function reportError(e: ReportError) {
  return new AppError('VALIDATION_FAILED', e.message, { details: e.details });
}

export class ReportService {
  constructor(private readonly entities: EntityService) {}

  private async models(req: Request) {
    return this.entities.models(req.ctx.tenantId!);
  }

  private async report(req: Request, key: string): Promise<ReportDefinition> {
    const models = await this.models(req);
    const report = models.metadata.reports.find((r) => r.key === key);
    if (!report) throw new AppError('NOT_FOUND', `No report "${key}"`);
    if (!(await req.ctx.can(`report.${key}`)))
      throw new AppError('FORBIDDEN', 'You don’t have permission to see this report');
    return report;
  }

  async list(req: Request) {
    const models = await this.models(req);
    const items = [];
    for (const r of models.metadata.reports) {
      if (!(await req.ctx.can(`report.${r.key}`))) continue;
      items.push(summary(r));
    }
    return { items };
  }

  async definition(req: Request, key: string) {
    return summary(await this.report(req, key));
  }

  /** Runs for the signed-in user (scope + field access). */
  async run(req: Request, key: string, params: Record<string, unknown>, limit = SCREEN_LIMIT) {
    const report = await this.report(req, key);
    const models = await this.models(req);
    const access = await req.ctx.access();
    if (!access || !req.ctx.companyId)
      throw new AppError('FORBIDDEN', 'You don’t have permission to see this report');
    const baseEntity =
      'entity' in report.source
        ? models.metadata.entities.find(
            (e) => e.key === (report.source as { entity: string }).entity,
          )
        : undefined;
    // Views declare the permission whose row scope applies (P5-16); others: company only.
    const viewScope = 'sqlView' in report.source ? report.source.scope?.permission : undefined;
    const scopeKey = baseEntity ? `${baseEntity.permissionsKey}.read` : viewScope;
    const scope = scopeKey ? scopeFilter(access, scopeKey) : undefined;
    return inTransaction(req, this.entities.db, {}, async (repo) => {
      try {
        return await runReport({
          tx: repo.tx,
          models,
          report,
          tenantId: repo.tenantId,
          companyIds: [req.ctx.companyId!],
          ...(scope ? { scope } : {}),
          params,
          today: todayIn(),
          limit,
          fieldLevel: (pk, field) => fieldLevel(fieldAccess(access, pk), field),
          mask: maskValue,
        });
      } catch (e) {
        if (e instanceof ReportError) throw reportError(e);
        throw e;
      }
    });
  }

  async export(req: Request, key: string, params: Record<string, unknown>, format: 'csv' | 'xlsx') {
    if (req.ctx.viewAs) throw new AppError('FORBIDDEN', 'View-as sessions can’t export');
    const report = await this.report(req, key);
    const result = await this.run(req, key, params, EXPORT_LIMIT);
    const columns = result.columns as ExportColumn[];
    const title = resolveText(report.label, req.ctx.locale);
    const body =
      format === 'csv'
        ? toCsv(columns, result.rows, req.ctx.locale)
        : await toXlsx(title, columns, result.rows, req.ctx.locale);
    return { body, name: `${key}.${format}`, truncated: result.truncated };
  }

  /** PDF: the rows are fixed now (the user's view), the worker prints them. */
  async pdfJob(req: Request, key: string, params: Record<string, unknown>) {
    if (req.ctx.viewAs) throw new AppError('FORBIDDEN', 'View-as sessions can’t export');
    const report = await this.report(req, key);
    const result = await this.run(req, key, params, EXPORT_LIMIT);
    return inTransaction(req, this.entities.db, {}, async (repo) => {
      const jobId = await createJob(repo, 'report', {
        title: resolveText(report.label, req.ctx.locale),
        columns: result.columns,
        rows: result.rows,
        locale: req.ctx.locale,
        name: `${key}.pdf`,
      });
      await publish(
        repo,
        reportJobRequested,
        { jobId },
        { aggregate: 'core.job', aggregateId: jobId },
      );
      return { jobId };
    });
  }

  /** The generic list export (`GET /e/:entity/export`): the user's filter/sort/search, visible fields. */
  async exportEntity(
    req: Request,
    entityKey: string,
    query: {
      format: 'csv' | 'xlsx';
      filter?: string | undefined;
      sort?: string | undefined;
      q?: string | undefined;
    },
  ) {
    if (req.ctx.viewAs) throw new AppError('FORBIDDEN', 'View-as sessions can’t export');
    const models = await this.models(req);
    const model = models.get(entityKey);
    if (!(await req.ctx.can(`${model.def.permissionsKey}.export`)))
      throw new AppError('FORBIDDEN', 'You don’t have permission to export this');
    let filter: Filter | undefined;
    try {
      filter = query.filter ? parseFilterParam(query.filter) : undefined;
    } catch (e) {
      throw new AppError('VALIDATION_FAILED', e instanceof Error ? e.message : 'Invalid filter');
    }
    const sort = query.sort ? SortParam.parse(query.sort) : undefined;
    const rows: Record<string, unknown>[] = [];
    for (let page = 1; rows.length < EXPORT_LIMIT; page++) {
      const result = await this.entities.list(req, entityKey, {
        page,
        pageSize: 1000,
        ...(filter ? { filter } : {}),
        ...(sort ? { sort } : {}),
        ...(query.q ? { q: query.q } : {}),
      });
      rows.push(...result.data);
      if (result.data.length < 1000) break;
    }
    const meta = await this.entities.models(req.ctx.tenantId!);
    const def = meta.get(entityKey).def;
    const visible = new Set(rows.flatMap((r) => Object.keys(r)));
    const columns: ExportColumn[] = [
      ...def.fields
        .filter((f) => f.type !== 'table' && visible.has(f.key))
        .map((f): ExportColumn => ({ key: f.key, label: f.label, format: exportFormat(f.type) })),
    ];
    const title = resolveText(def.labelPlural, req.ctx.locale);
    const body =
      query.format === 'csv'
        ? toCsv(columns, rows, req.ctx.locale)
        : await toXlsx(title, columns, rows, req.ctx.locale);
    return { body, name: `${entityKey.replace('.', '-')}.${query.format}` };
  }

  // ---------------------------------------------------------------- schedules

  private async scheduleKey(req: Request, action: 'read' | 'create' | 'update' | 'delete') {
    if (!(await req.ctx.can(`rpt.schedule.${action}`)))
      throw new AppError('FORBIDDEN', 'You don’t have permission to do this');
  }

  async schedules(req: Request, key: string) {
    await this.report(req, key);
    await this.scheduleKey(req, 'read');
    return inTransaction(
      req,
      this.entities.db,
      { permission: 'rpt.schedule.read' },
      async (repo) => {
        const { rows } = await schedules.list(repo, {
          orderBy: asc(reportSchedules.name),
          limit: 200,
        });
        return rows.filter((r) => r.reportKey === key).map(scheduleView);
      },
    );
  }

  async createSchedule(
    req: Request,
    key: string,
    input: {
      name: string;
      cron: string;
      params: Record<string, unknown>;
      format: 'xlsx' | 'csv' | 'pdf';
      recipients: string[];
      active: boolean;
    },
  ) {
    await this.report(req, key);
    await this.scheduleKey(req, 'create');
    if (!isValidCron(input.cron)) {
      throw new AppError('VALIDATION_FAILED', 'Not a valid schedule', {
        details: [
          { path: 'cron', code: 'invalid', message: 'Use five cron fields, e.g. "0 8 * * 1"' },
        ],
      });
    }
    // The parameters must run now (wrong values fail here, not at 8 a.m.).
    await this.run(req, key, input.params, 1);
    return inTransaction(
      req,
      this.entities.db,
      { permission: 'rpt.schedule.create' },
      async (repo) => scheduleView(await schedules.insert(repo, { reportKey: key, ...input })),
    );
  }

  async deleteSchedule(req: Request, id: string, version: number) {
    await this.scheduleKey(req, 'delete');
    await inTransaction(req, this.entities.db, { permission: 'rpt.schedule.delete' }, (repo) =>
      schedules.softDelete(repo, id, version),
    );
  }
}

function exportFormat(type: string): ExportColumn['format'] {
  if (type === 'money') return 'money';
  if (type === 'int' || type === 'decimal') return 'number';
  if (type === 'percent') return 'percent';
  if (type === 'date') return 'date';
  return 'text';
}

function summary(r: ReportDefinition) {
  const required = new Set(r.filters.filter((f) => f.required && f.param).map((f) => f.param!));
  return {
    key: r.key,
    label: r.label,
    description: r.description ?? null,
    category: r.category,
    params: r.params.map((p) => ({
      key: p.key,
      type: p.type,
      label: p.label,
      ...(p.default !== undefined ? { default: p.default } : {}),
      ...(p.lookupEntity ? { lookupEntity: p.lookupEntity } : {}),
      required: required.has(p.key),
    })),
    columns: r.columns.map((c) => ({ key: c.key, label: c.label, format: c.format ?? null })),
    chart: r.chart ?? null,
  };
}

function scheduleView(row: typeof reportSchedules.$inferSelect) {
  return {
    id: row.id,
    reportKey: row.reportKey,
    name: row.name,
    cron: row.cron,
    params: row.params as Record<string, unknown>,
    format: row.format as 'xlsx' | 'csv' | 'pdf',
    recipients: row.recipients,
    active: row.active,
    lastRunAt: row.lastRunAt?.toISOString() ?? null,
    lastStatus: row.lastStatus,
    version: row.version,
  };
}
