// Issuing numbers (docs/03 §10, P1-09). Always inside the caller's (document's) transaction,
// opened with `withTenant` so RLS applies.
//
// The counter is one upsert:
//   INSERT … VALUES (start_value) ON CONFLICT (series_id, period_key)
//   DO UPDATE SET last_value = last_value + 1 RETURNING last_value
// It takes the counter row's lock exactly like `SELECT … FOR UPDATE` and keeps it until the
// document commits; parallel transactions queue on it. The first number of a new period is
// raced safely too (the second inserter waits on the unique key, then updates). A rollback undoes
// the increment, so committed numbers are gap-free and never repeat.
import { AppError } from '@nexus/contracts';
import {
  branches,
  companies,
  numberSeries,
  numberSeriesCounters,
  type Transaction,
} from '@nexus/db';
import { and, eq, isNull, or, sql } from 'drizzle-orm';

import {
  type BusinessDate,
  businessToday,
  draftLabel,
  type FiscalYearLabel,
  MissingTokenValueError,
  parseBusinessDate,
  periodKey,
  renderNumber,
  type ResetPolicy,
} from './format.js';

export interface NextNumberInput {
  companyId: string;
  /** The document's branch: picks a branch series when there is one, fills `{BR}`. */
  branchId?: string | null;
  /** Document type key (`re.money_receipt`). */
  docType: string;
  /** Business date `YYYY-MM-DD` (posting date); default today in Asia/Dhaka. */
  date?: string;
  /** Fills `{PRJ}`. */
  projectCode?: string | null;
}

export interface IssuedNumber {
  number: string;
  seriesId: string;
  periodKey: string;
  value: number;
}

export interface NumberingOptions {
  /** `{PREFIX}` of an enabled document type; undefined = type unknown or its feature is off. */
  prefixOf: (docType: string) => string | undefined;
  now?: () => Date;
}

/** A series with what rendering needs (company code, FY settings, branch code). */
export interface SeriesForNumbering {
  id: string;
  tenantId: string;
  docType: string;
  format: string;
  resetPolicy: ResetPolicy;
  startValue: number;
  companyCode: string;
  fiscalYearStart: number;
  fiscalYearLabel: FiscalYearLabel;
}

export interface PeekInput {
  date?: string;
  branchCode?: string | null;
  projectCode?: string | null;
}

export interface PeekResult {
  /** The next number, or null when the format needs a branch/project value not given. */
  number: string | null;
  value: number;
  periodKey: string;
  /** Last number issued in this period (0 = none yet). */
  lastValue: number;
}

const noSeries = (docType: string) =>
  new AppError('INVALID_STATE', `No active number series for ${docType}`, {
    details: [
      {
        path: 'docType',
        code: 'no_number_series',
        message: `No active number series for ${docType}`,
      },
    ],
  });

export class NumberingService {
  private readonly now: () => Date;

  constructor(private readonly options: NumberingOptions) {
    this.now = options.now ?? (() => new Date());
  }

  private date(value: string | undefined): BusinessDate {
    try {
      return parseBusinessDate(value ?? businessToday(this.now()));
    } catch {
      throw new AppError('VALIDATION_FAILED', 'Invalid document date', {
        details: [{ path: 'date', code: 'invalid_date', message: 'Use YYYY-MM-DD' }],
      });
    }
  }

  /** Issues the next number for a document. Call inside the document's transaction. */
  async next(tx: Transaction, input: NextNumberInput): Promise<IssuedNumber> {
    const prefix = this.options.prefixOf(input.docType);
    if (prefix === undefined) throw noSeries(input.docType);
    const date = this.date(input.date);
    const branchId = input.branchId ?? null;

    const [row] = await tx
      .select({
        id: numberSeries.id,
        tenantId: numberSeries.tenantId,
        format: numberSeries.format,
        resetPolicy: numberSeries.resetPolicy,
        startValue: numberSeries.startValue,
        companyCode: companies.code,
        fiscalYearStart: companies.fiscalYearStart,
        fiscalYearLabel: companies.fiscalYearLabel,
      })
      .from(numberSeries)
      .innerJoin(companies, eq(companies.id, numberSeries.companyId))
      .where(
        and(
          eq(numberSeries.companyId, input.companyId),
          eq(numberSeries.docType, input.docType),
          eq(numberSeries.active, true),
          isNull(numberSeries.deletedAt),
          branchId
            ? or(eq(numberSeries.branchId, branchId), isNull(numberSeries.branchId))
            : isNull(numberSeries.branchId),
        ),
      )
      // Branch series first; FOR SHARE keeps the series from being edited until we commit.
      .orderBy(sql`${numberSeries.branchId} is null`)
      .limit(1)
      .for('share', { of: numberSeries });
    if (!row) throw noSeries(input.docType);

    let branchCode: string | null = null;
    if (branchId) {
      const [branch] = await tx
        .select({ code: branches.code })
        .from(branches)
        .where(
          and(
            eq(branches.id, branchId),
            eq(branches.companyId, input.companyId),
            isNull(branches.deletedAt),
          ),
        );
      if (!branch) {
        throw new AppError('VALIDATION_FAILED', 'Unknown branch', {
          details: [{ path: 'branchId', code: 'not_found', message: 'Unknown branch' }],
        });
      }
      branchCode = branch.code;
    }

    const period = periodKey(row.resetPolicy, date, row.fiscalYearStart);
    // Render once before taking the number: a missing {BR}/{PRJ} must not consume a value.
    const render = (value: number) =>
      renderNumber(row.format, {
        prefix,
        companyCode: row.companyCode,
        branchCode,
        projectCode: input.projectCode ?? null,
        fiscalYearStart: row.fiscalYearStart,
        fiscalYearLabel: row.fiscalYearLabel,
        date,
        value,
      });
    try {
      render(row.startValue);
    } catch (err) {
      if (err instanceof MissingTokenValueError) {
        const path = err.token === 'BR' ? 'branchId' : 'projectCode';
        throw new AppError('VALIDATION_FAILED', err.message, {
          details: [{ path, code: 'required_by_number_format', message: err.message }],
        });
      }
      throw err;
    }

    const [counter] = await tx
      .insert(numberSeriesCounters)
      .values({
        tenantId: row.tenantId,
        seriesId: row.id,
        periodKey: period,
        lastValue: row.startValue,
      })
      .onConflictDoUpdate({
        target: [numberSeriesCounters.seriesId, numberSeriesCounters.periodKey],
        set: {
          lastValue: sql`"number_series_counters"."last_value" + 1`,
          updatedAt: sql`now()`,
        },
      })
      .returning({ value: numberSeriesCounters.lastValue });
    const value = counter!.value;
    return { number: render(value), seriesId: row.id, periodKey: period, value };
  }

  /** What the next number would be, without taking it (admin list, previews). */
  async peek(
    tx: Transaction,
    series: SeriesForNumbering,
    input: PeekInput = {},
  ): Promise<PeekResult> {
    const date = this.date(input.date);
    const period = periodKey(series.resetPolicy, date, series.fiscalYearStart);
    const [counter] = await tx
      .select({ lastValue: numberSeriesCounters.lastValue })
      .from(numberSeriesCounters)
      .where(
        and(
          eq(numberSeriesCounters.seriesId, series.id),
          eq(numberSeriesCounters.periodKey, period),
        ),
      );
    const lastValue = counter?.lastValue ?? 0;
    const value = counter ? counter.lastValue + 1 : series.startValue;
    return {
      number: this.sample(series, { ...input, value, date }),
      value,
      periodKey: period,
      lastValue,
    };
  }

  /**
   * Renders a format with a value (no database) — the format builder's live preview. `{BR}`/
   * `{PRJ}` without a value show as `BR`/`PRJ` placeholders instead of failing.
   */
  sample(
    series: Pick<
      SeriesForNumbering,
      'docType' | 'format' | 'companyCode' | 'fiscalYearStart' | 'fiscalYearLabel'
    >,
    input: {
      value: number;
      date?: BusinessDate | string;
      branchCode?: string | null;
      projectCode?: string | null;
    },
  ): string {
    const date = typeof input.date === 'object' ? input.date : this.date(input.date);
    return renderNumber(series.format, {
      prefix: this.options.prefixOf(series.docType) ?? 'DOC',
      companyCode: series.companyCode,
      branchCode: input.branchCode ?? 'BR',
      projectCode: input.projectCode ?? 'PRJ',
      fiscalYearStart: series.fiscalYearStart,
      fiscalYearLabel: series.fiscalYearLabel,
      date,
      value: input.value,
    });
  }

  /** Temporary number for a draft (`DRAFT-000123`); not gap-free, never reused. */
  async draft(tx: Transaction): Promise<string> {
    const result = await tx.execute<{ value: string }>(
      sql`select nextval('number_draft_seq') as value`,
    );
    return draftLabel(Number(result.rows[0]!.value));
  }

  /** True once the series has issued a committed number (its numbering is then locked). */
  async inUse(tx: Transaction, seriesId: string): Promise<boolean> {
    const rows = await tx
      .select({ one: sql<number>`1` })
      .from(numberSeriesCounters)
      .where(eq(numberSeriesCounters.seriesId, seriesId))
      .limit(1);
    return rows.length > 0;
  }
}
