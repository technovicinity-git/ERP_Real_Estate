// Number series administration (docs/03 §10, 07 /admin/number-series, P1-09). Series belong to
// the request's company and are written through the repository (company scope, optimistic lock,
// audit diff). Once a series has issued numbers its numbering (format, reset, branch, document
// type, start value) is locked: changing it could repeat or skip numbers — deactivate it and
// create a new series instead. Name and active can always change.
import {
  AppError,
  type CreateNumberSeriesRequest,
  CreateNumberSeriesRequestSchema,
  type DocumentTypeView,
  type FiscalYearLabelValue,
  type FormatProblem,
  type NumberSeriesListResponse,
  type NumberSeriesView,
  type PreviewNumberFormatRequest,
  PreviewNumberFormatRequestSchema,
  type PreviewNumberFormatResponse,
  type UpdateNumberSeriesRequest,
  UpdateNumberSeriesRequestSchema,
} from '@nexus/contracts';
import type { CatalogDocumentType } from '@nexus/core-metadata';
import {
  type FormatError,
  NumberingService,
  type ResetPolicy,
  type SeriesForNumbering,
  validateFormat,
} from '@nexus/core-numbering';
import {
  auditLog,
  branches,
  companies,
  type Database,
  defineRepository,
  numberSeries,
  type RepoContext,
} from '@nexus/db';
import { and, asc, eq, isNull } from 'drizzle-orm';

export const numberSeriesRepo = defineRepository({
  table: numberSeries,
  entity: 'core.number_series',
});

type SeriesRow = typeof numberSeries.$inferSelect;
type Company = {
  id: string;
  code: string;
  fiscalYearStart: number;
  fiscalYearLabel: FiscalYearLabelValue;
};

/** Fields locked once a series has issued numbers. */
const NUMBERING_FIELDS = ['docType', 'format', 'resetPolicy', 'branchId', 'startValue'] as const;

const PROBLEM_MESSAGES: Record<FormatError['code'], string> = {
  empty: 'Enter a format',
  too_long: 'The format is longer than 64 characters',
  invalid_character: 'Use only letters, digits and - / _ . outside tokens',
  unknown_token: 'Unknown token',
  counter_missing: 'Add a counter such as {#####}',
  counter_repeated: 'Use only one counter',
  counter_width: 'The counter needs 3 to 12 #',
  period_missing: 'The number must show the reset period',
  branch_missing: 'A branch series must contain {BR}',
};

const fieldError = (path: string, code: string, message: string) =>
  new AppError('VALIDATION_FAILED', message, { details: [{ path, code, message }] });

export class NumberSeriesAdmin {
  readonly numbering: NumberingService;
  private readonly types: ReadonlyMap<string, CatalogDocumentType>;

  constructor(
    readonly db: Database,
    documentTypes: readonly CatalogDocumentType[],
    now?: () => Date,
  ) {
    this.types = new Map(documentTypes.map((d) => [d.key, d]));
    this.numbering = new NumberingService({
      prefixOf: (key) => this.types.get(key)?.prefix,
      ...(now ? { now } : {}),
    });
  }

  documentTypes(): DocumentTypeView[] {
    return [...this.types.values()].map((d) => ({
      key: d.key,
      label: d.label,
      module: d.module,
      prefix: d.prefix,
      defaultFormat: d.defaultFormat,
      defaultReset: d.defaultReset,
    }));
  }

  async list(repo: RepoContext): Promise<NumberSeriesListResponse> {
    const company = await this.company(repo);
    const { rows } = await numberSeriesRepo.list(repo, {
      orderBy: [asc(numberSeries.docType), asc(numberSeries.key)],
      limit: 1000,
    });
    // Every branch of the company (series may point at a since-deleted one: those too).
    const branchRows = await repo.tx
      .select({
        id: branches.id,
        code: branches.code,
        name: branches.name,
        deletedAt: branches.deletedAt,
      })
      .from(branches)
      .where(eq(branches.companyId, company.id))
      .orderBy(asc(branches.code));
    const byId = new Map(branchRows.map(({ id, code, name }) => [id, { id, code, name }]));
    const items: NumberSeriesView[] = [];
    for (const row of rows) items.push(await this.view(repo, row, company, byId));
    return {
      items,
      settings: {
        companyId: company.id,
        fiscalYearLabel: company.fiscalYearLabel,
        fiscalYearStart: company.fiscalYearStart,
      },
      branches: branchRows
        .filter((b) => b.deletedAt === null)
        .map(({ id, code, name }) => ({ id, code, name })),
    };
  }

  async get(repo: RepoContext, id: string): Promise<NumberSeriesView> {
    const row = await numberSeriesRepo.getById(repo, id);
    return this.view(repo, row, await this.company(repo));
  }

  async create(repo: RepoContext, input: CreateNumberSeriesRequest): Promise<NumberSeriesView> {
    const body = CreateNumberSeriesRequestSchema.parse(input);
    const company = await this.company(repo);
    this.assertDocType(body.docType);
    await this.assertBranch(repo, company.id, body.branchId);
    this.assertFormat(body.format, body.resetPolicy, body.branchId);
    const row = await numberSeriesRepo.insert(repo, {
      key: body.key,
      name: body.name,
      docType: body.docType,
      format: body.format,
      resetPolicy: body.resetPolicy,
      branchId: body.branchId,
      startValue: body.startValue,
      active: body.active,
    });
    return this.view(repo, row, company);
  }

  async update(
    repo: RepoContext,
    id: string,
    input: UpdateNumberSeriesRequest,
  ): Promise<NumberSeriesView> {
    const { version, ...changes } = UpdateNumberSeriesRequestSchema.parse(input);
    const company = await this.company(repo);
    const current = await numberSeriesRepo.getById(repo, id);
    // Lock the series: `next()` holds FOR SHARE on it while a document takes a number, so a
    // numbering change waits for in-flight documents and then sees their counters.
    await repo.tx
      .select({ id: numberSeries.id })
      .from(numberSeries)
      .where(eq(numberSeries.id, id))
      .for('update');

    const changed = NUMBERING_FIELDS.filter(
      (f) => changes[f] !== undefined && changes[f] !== current[f],
    );
    if (changed.length && (await this.numbering.inUse(repo.tx, id))) {
      const message = 'This series has issued numbers; its numbering can no longer change';
      throw new AppError('INVALID_STATE', message, {
        details: changed.map((path) => ({ path, code: 'series_in_use', message })),
      });
    }
    const next = { ...current, ...stripUndefined(changes) };
    if (changes.docType !== undefined && changes.docType !== current.docType) {
      this.assertDocType(next.docType);
    }
    if (changes.branchId !== undefined) await this.assertBranch(repo, company.id, next.branchId);
    if (changed.length) this.assertFormat(next.format, next.resetPolicy, next.branchId);

    const row = await numberSeriesRepo.update(repo, id, version, stripUndefined(changes));
    return this.view(repo, row, company);
  }

  async preview(
    repo: RepoContext,
    input: PreviewNumberFormatRequest,
  ): Promise<PreviewNumberFormatResponse> {
    const body = PreviewNumberFormatRequestSchema.parse(input);
    const company = await this.company(repo);
    const problems: FormatProblem[] = validateFormat(body.format, {
      resetPolicy: body.resetPolicy,
      branchSpecific: body.branchId !== null,
    });
    if (!this.types.has(body.docType)) problems.unshift({ code: 'unknown_document_type' });
    if (problems.length) return { sample: null, problems };
    const branchCode = body.branchId
      ? await this.branchCode(repo, company.id, body.branchId)
      : null;
    const sample = this.numbering.sample(
      { docType: body.docType, format: body.format, ...companyFields(company) },
      { value: body.startValue, ...(body.date ? { date: body.date } : {}), branchCode },
    );
    return { sample, problems: [] };
  }

  /** `{FY}` style for the request's company; audited as a settings change. */
  async setFiscalYearLabel(
    repo: RepoContext,
    label: FiscalYearLabelValue,
  ): Promise<{ companyId: string; fiscalYearLabel: FiscalYearLabelValue }> {
    const company = await this.company(repo);
    if (company.fiscalYearLabel !== label) {
      await repo.tx
        .update(companies)
        .set({ fiscalYearLabel: label, updatedAt: new Date(), updatedBy: repo.userId })
        .where(eq(companies.id, company.id));
      await repo.tx.insert(auditLog).values({
        tenantId: repo.tenantId,
        companyId: company.id,
        userId: repo.userId,
        action: 'settings_change',
        entity: 'core.company',
        recordId: company.id,
        before: { fiscal_year_label: company.fiscalYearLabel },
        after: { fiscal_year_label: label },
        ip: repo.meta?.ip ?? null,
        userAgent: repo.meta?.userAgent?.slice(0, 512) ?? null,
        requestId: repo.meta?.requestId ?? null,
      });
    }
    return { companyId: company.id, fiscalYearLabel: label };
  }

  // ------------------------------------------------------------------ helpers

  private async company(repo: RepoContext): Promise<Company> {
    if (!repo.companyId) throw new AppError('BAD_REQUEST', 'Choose a company first');
    const [row] = await repo.tx
      .select({
        id: companies.id,
        code: companies.code,
        fiscalYearStart: companies.fiscalYearStart,
        fiscalYearLabel: companies.fiscalYearLabel,
      })
      .from(companies)
      .where(and(eq(companies.id, repo.companyId), isNull(companies.deletedAt)));
    if (!row) throw new AppError('NOT_FOUND', 'Company not found');
    return row;
  }

  private async view(
    repo: RepoContext,
    row: SeriesRow,
    company: Company,
    branchById?: ReadonlyMap<string, { id: string; code: string; name: string }>,
  ): Promise<NumberSeriesView> {
    let branch: { id: string; code: string; name: string } | null = null;
    if (row.branchId) {
      branch = branchById?.get(row.branchId) ?? null;
      if (!branch) {
        const [b] = await repo.tx
          .select({ id: branches.id, code: branches.code, name: branches.name })
          .from(branches)
          .where(eq(branches.id, row.branchId));
        branch = b ?? null;
      }
    }
    const series: SeriesForNumbering = {
      id: row.id,
      tenantId: row.tenantId,
      docType: row.docType,
      format: row.format,
      resetPolicy: row.resetPolicy,
      startValue: row.startValue,
      ...companyFields(company),
    };
    const peek = await this.numbering.peek(repo.tx, series, { branchCode: branch?.code ?? null });
    return {
      id: row.id,
      version: row.version,
      companyId: row.companyId,
      key: row.key,
      name: row.name,
      docType: row.docType,
      docTypeEnabled: this.types.has(row.docType),
      format: row.format,
      resetPolicy: row.resetPolicy,
      branch,
      startValue: row.startValue,
      active: row.active,
      inUse: await this.numbering.inUse(repo.tx, row.id),
      nextNumber: peek.number,
      lastValue: peek.lastValue,
      periodKey: peek.periodKey,
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  private assertDocType(key: string): void {
    if (!this.types.has(key)) {
      throw fieldError('docType', 'unknown_document_type', 'This document type is not available');
    }
  }

  private async branchCode(
    repo: RepoContext,
    companyId: string,
    branchId: string,
  ): Promise<string> {
    const [b] = await repo.tx
      .select({ code: branches.code })
      .from(branches)
      .where(
        and(
          eq(branches.id, branchId),
          eq(branches.companyId, companyId),
          isNull(branches.deletedAt),
        ),
      );
    if (!b) throw fieldError('branchId', 'not_found', 'Unknown branch');
    return b.code;
  }

  private async assertBranch(repo: RepoContext, companyId: string, branchId: string | null) {
    if (branchId) await this.branchCode(repo, companyId, branchId);
  }

  private assertFormat(format: string, resetPolicy: ResetPolicy, branchId: string | null): void {
    const problems = validateFormat(format, { resetPolicy, branchSpecific: branchId !== null });
    if (problems.length) {
      throw new AppError('VALIDATION_FAILED', 'The number format is not valid', {
        details: problems.map((p) => ({
          path: 'format',
          code: p.code,
          message: p.value ? `${PROBLEM_MESSAGES[p.code]}: ${p.value}` : PROBLEM_MESSAGES[p.code],
        })),
      });
    }
  }
}

function companyFields(company: Company) {
  return {
    companyCode: company.code,
    fiscalYearStart: company.fiscalYearStart,
    fiscalYearLabel: company.fiscalYearLabel,
  };
}

function stripUndefined<T extends object>(value: T): { [K in keyof T]: Exclude<T[K], undefined> } {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as {
    [K in keyof T]: Exclude<T[K], undefined>;
  };
}
