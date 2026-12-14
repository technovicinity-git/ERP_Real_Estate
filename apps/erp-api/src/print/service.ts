// Printing (docs/03 §11, 07 §4.5, P2-14). Who may print: holders of `print.<template>` who can
// read the record (its row scope). The printed data is what the user sees — the same field
// access as the API (hidden fields absent, masked fields masked). Preview renders HTML at once;
// a PDF is a background job in the worker, cached per template version, record version,
// language and requesting user.
import { createHash } from 'node:crypto';

import { AppError, todayIn } from '@nexus/contracts';
import { publish } from '@nexus/core-events';
import { type PrintTemplate, resolveText } from '@nexus/core-metadata';
import { renderPrint } from '@nexus/core-print';
import { asyncJobs, companies, files, printRenders, withTenant } from '@nexus/db';
import { createJob, jobView, printRequested, templateHash } from '@nexus/engine';
import { and, eq, isNull } from 'drizzle-orm';
import type { Request } from 'express';

import type { EntityService } from '../entities/service.js';
import { inTransaction } from '../repo-context.js';
import { contactOf, formatAddress } from '../setup/service.js';
import type { PrintDataRegistry } from './data.js';

export class PrintService {
  constructor(
    private readonly entities: EntityService,
    private readonly extra?: PrintDataRegistry,
  ) {}

  private async template(req: Request, key: string, entity: string): Promise<PrintTemplate> {
    const models = await this.entities.models(req.ctx.tenantId!);
    const template = models.metadata.printTemplates.find(
      (t) => t.key === key && t.entity === entity,
    );
    if (!template) throw new AppError('NOT_FOUND', `No print template "${key}"`);
    if (!(await req.ctx.can(`print.${key}`)))
      throw new AppError('FORBIDDEN', 'You don’t have permission to print this');
    return template;
  }

  async templates(req: Request, entity: string) {
    const models = await this.entities.models(req.ctx.tenantId!);
    const items = [];
    for (const t of models.metadata.printTemplates.filter((x) => x.entity === entity)) {
      if (await req.ctx.can(`print.${t.key}`)) {
        items.push({
          key: t.key,
          label: t.label,
          paper: typeof t.paper === 'string' ? t.paper : 'custom',
          locale: t.locale,
        });
      }
    }
    return { items };
  }

  /**
   * What the template sees: the record as the user may see it, children, titles, company, and
   * what the template's module computes for it (`extra`, P5-17).
   */
  private async data(req: Request, template: PrintTemplate, entity: string, id: string) {
    const { data: record, titles } = await this.entities.get(req, entity, id); // read + scope + field access
    const models = await this.entities.models(req.ctx.tenantId!);
    const model = models.get(entity);
    const children: Record<string, Record<string, unknown>[]> = {};
    for (const f of model.def.fields)
      if (f.type === 'table' && Array.isArray(record[f.key]))
        children[f.key] = record[f.key] as Record<string, unknown>[];
    const company = req.ctx.companyId
      ? await withTenant({ db: this.entities.db, tenantId: req.ctx.tenantId! }, async (tx) => {
          const [c] = await tx
            .select({
              id: companies.id,
              code: companies.code,
              name: companies.name,
              legalName: companies.legalName,
              bin: companies.bin,
              tin: companies.tin,
              address: companies.address,
            })
            .from(companies)
            .where(eq(companies.id, req.ctx.companyId!));
          // One line for prints (the profile stores it in parts, P9-10).
          return c ? { ...c, address: formatAddress(c.address), ...contactOf(c.address) } : {};
        })
      : {};
    const provider = this.extra?.get(template.key);
    const extra = provider ? await provider(req, { entity, id, record }) : undefined;
    return {
      record,
      children,
      titles,
      company,
      user: { username: req.ctx.user?.username ?? '' },
      today: todayIn(),
      ...(extra ? { extra } : {}),
    };
  }

  private localeOf(req: Request, template: PrintTemplate, asked?: 'en' | 'bn'): 'en' | 'bn' {
    if (asked) return asked;
    return template.locale === 'user' ? req.ctx.locale : template.locale;
  }

  private translations(
    template: PrintTemplate,
    translations: { locale: string; key: string; text: string }[],
    locale: string,
  ) {
    const prefix = `${template.key}.`;
    return Object.fromEntries(
      translations
        .filter((t) => t.locale === locale && t.key.startsWith(prefix))
        .map((t) => [t.key.slice(prefix.length), t.text]),
    );
  }

  /** HTML preview (no scripts, no network; served with a sandbox CSP). */
  async preview(req: Request, key: string, entity: string, id: string, asked?: 'en' | 'bn') {
    const template = await this.template(req, key, entity);
    const locale = this.localeOf(req, template, asked);
    const models = await this.entities.models(req.ctx.tenantId!);
    const data = await this.data(req, template, entity, id);
    return renderPrint(template, data, {
      locale,
      translations: this.translations(template, models.metadata.translations, locale),
    }).html;
  }

  /** A PDF: the cached one of this record version, or a new background job. */
  async request(
    req: Request,
    input: { template: string; entity: string; recordId: string; locale?: 'en' | 'bn' | undefined },
  ) {
    if (req.ctx.viewAs) throw new AppError('FORBIDDEN', 'View-as sessions can’t print');
    const template = await this.template(req, input.template, input.entity);
    const locale = this.localeOf(req, template, input.locale);
    const data = await this.data(req, template, input.entity, input.recordId);
    // Computed data (a statement's receipts, today's date) changes without the record's version:
    // it is part of the cache key, so a stale PDF is never served.
    const hash = data.extra
      ? createHash('sha256')
          .update(`${templateHash(template)}:${JSON.stringify(data.extra)}`)
          .digest('hex')
          .slice(0, 32)
      : templateHash(template);
    const version = Number(data.record['version']);
    const models = await this.entities.models(req.ctx.tenantId!);
    return inTransaction(req, this.entities.db, {}, async (repo) => {
      const [cached] = await repo.tx
        .select({ fileId: printRenders.fileId })
        .from(printRenders)
        .innerJoin(files, eq(files.id, printRenders.fileId))
        .where(
          and(
            eq(printRenders.templateHash, hash),
            eq(printRenders.entity, input.entity),
            eq(printRenders.recordId, input.recordId),
            eq(printRenders.recordVersion, version),
            eq(printRenders.locale, locale),
            eq(files.uploadedBy, repo.userId!),
            isNull(files.deletedAt),
          ),
        )
        .limit(1);
      if (cached) return { status: 'done' as const, jobId: null, fileId: cached.fileId };
      const jobId = await createJob(repo, 'print', {
        template: template.key,
        templateHash: hash,
        entity: input.entity,
        recordId: input.recordId,
        recordVersion: version,
        locale,
        data,
        translations: this.translations(template, models.metadata.translations, locale),
      });
      await publish(repo, printRequested, { jobId }, { aggregate: 'core.job', aggregateId: jobId });
      return { status: 'queued' as const, jobId, fileId: null };
    });
  }

  /** A background job of the signed-in user. */
  async job(req: Request, id: string) {
    return inTransaction(req, this.entities.db, {}, async (repo) => {
      const [row] = await repo.tx
        .select()
        .from(asyncJobs)
        .where(and(eq(asyncJobs.id, id), eq(asyncJobs.requestedBy, repo.userId!)));
      if (!row) throw new AppError('NOT_FOUND', 'Job not found');
      return jobView(row);
    });
  }

  label(t: PrintTemplate, req: Request) {
    return resolveText(t.label, req.ctx.locale);
  }
}
