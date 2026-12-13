// AC (P1-09): 50 parallel → no duplicates, no gaps on commit. Plus period resets, branch series,
// missing series, start values, drafts and tenant isolation — through the app role (RLS on).
import { AppError } from '@nexus/contracts';
import {
  branches,
  companies,
  createDb,
  type DbHandle,
  newId,
  numberSeries,
  numberSeriesCounters,
  runMigrations,
  tenants,
  type Transaction,
  withTenant,
} from '@nexus/db';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { startTestDatabase, type TestDatabase } from '../../../db/test/support/postgres.js';
import { type IssuedNumber, NumberingService } from '../../src/service.js';

const T1 = newId();
const T2 = newId();
const CO = newId();
const CO2 = newId();
const BR_DHK = newId();
const BR_CTG = newId();

const PREFIXES: Record<string, string> = {
  're.money_receipt': 'MR',
  're.booking': 'BK',
  'acc.journal': 'JV',
  're.lease': 'LS',
};
const numbering = new NumberingService({ prefixOf: (t) => PREFIXES[t] });

let pg: TestDatabase;
let owner: DbHandle;
let app: DbHandle;

const inT1 = <T>(fn: (tx: Transaction) => Promise<T>, tenantId = T1) =>
  withTenant({ db: app.db, tenantId }, fn);

async function series(values: {
  docType: string;
  format: string;
  resetPolicy: 'never' | 'yearly' | 'fiscal_yearly' | 'monthly';
  companyId?: string;
  branchId?: string | null;
  startValue?: number;
  active?: boolean;
  tenantId?: string;
}): Promise<string> {
  const id = newId();
  await owner.db.insert(numberSeries).values({
    id,
    tenantId: values.tenantId ?? T1,
    companyId: values.companyId ?? CO,
    key: `s${id.slice(-8)}`,
    name: values.docType,
    docType: values.docType,
    format: values.format,
    resetPolicy: values.resetPolicy,
    branchId: values.branchId ?? null,
    startValue: values.startValue ?? 1,
    active: values.active ?? true,
  });
  return id;
}

beforeAll(async () => {
  pg = await startTestDatabase();
  await runMigrations({ connectionString: pg.ownerUrl });
  owner = createDb({ connectionString: pg.ownerUrl });
  // Enough connections for 50 transactions at once.
  app = createDb({ connectionString: pg.appUrl, max: 60 });
  await owner.db.insert(tenants).values([
    { id: T1, code: 't1', name: 'Tenant 1' },
    { id: T2, code: 't2', name: 'Tenant 2' },
  ]);
  await owner.db.insert(companies).values([
    { id: CO, tenantId: T1, code: 'NX', name: 'Nexus Homes' },
    { id: CO2, tenantId: T2, code: 'OT', name: 'Other', fiscalYearLabel: 'compact' },
  ]);
  await owner.db.insert(branches).values([
    { id: BR_DHK, tenantId: T1, companyId: CO, code: 'DHK', name: 'Dhaka' },
    { id: BR_CTG, tenantId: T1, companyId: CO, code: 'CTG', name: 'Chattogram' },
  ]);
});

afterAll(async () => {
  await app?.close();
  await owner?.close();
  await pg?.stop();
});

describe('AC: 50 parallel transactions', () => {
  async function race(docType: string, date: string) {
    const results = await Promise.allSettled(
      Array.from({ length: 50 }, (_, i) =>
        inT1(async (tx) => {
          const issued = await numbering.next(tx, { companyId: CO, docType, date });
          // Hold the number a moment so the others really queue behind the lock.
          await tx.execute('select pg_sleep(0.005)');
          // Every 5th document fails after taking its number → rolled back.
          if (i % 5 === 4) throw new Error('document failed');
          return issued;
        }),
      ),
    );
    const committed = results
      .filter((r): r is PromiseFulfilledResult<IssuedNumber> => r.status === 'fulfilled')
      .map((r) => r.value);
    const failed = results.filter((r) => r.status === 'rejected');
    return { committed, failed };
  }

  it('commits 40 numbers 1…40: no duplicates, no gaps, failures leave no hole', async () => {
    const id = await series({
      docType: 're.money_receipt',
      format: '{PREFIX}-{FY}-{#####}',
      resetPolicy: 'fiscal_yearly',
    });
    // Warm the period so the race is on an existing counter row.
    await inT1((tx) =>
      numbering.next(tx, { companyId: CO, docType: 're.money_receipt', date: '2026-07-01' }),
    );

    const { committed, failed } = await race('re.money_receipt', '2026-12-04');
    expect(failed).toHaveLength(10);
    const values = committed.map((n) => n.value).sort((a, b) => a - b);
    expect(values).toEqual(Array.from({ length: 40 }, (_, i) => i + 2));
    const numbers = new Set(committed.map((n) => n.number));
    expect(numbers.size).toBe(40);
    expect(numbers.has('MR-2026-27-00002')).toBe(true);
    expect(numbers.has('MR-2026-27-00041')).toBe(true);

    const [counter] = await owner.db
      .select()
      .from(numberSeriesCounters)
      .where(eq(numberSeriesCounters.seriesId, id));
    expect(counter).toMatchObject({ periodKey: 'FY2026', lastValue: 41 });
  });

  it('is just as safe when all 50 race for the first number of a new period', async () => {
    await series({ docType: 're.booking', format: 'BK-{YYYY}{MM}-{####}', resetPolicy: 'monthly' });
    const { committed, failed } = await race('re.booking', '2027-01-15');
    expect(failed).toHaveLength(10);
    expect(committed.map((n) => n.value).sort((a, b) => a - b)).toEqual(
      Array.from({ length: 40 }, (_, i) => i + 1),
    );
    expect(new Set(committed.map((n) => n.number)).size).toBe(40);
    expect(committed.every((n) => /^BK-202701-\d{4}$/.test(n.number))).toBe(true);
  });
});

describe('issuing numbers', () => {
  const next = (
    docType: string,
    date: string,
    extra: { branchId?: string; projectCode?: string } = {},
  ) => inT1((tx) => numbering.next(tx, { companyId: CO, docType, date, ...extra }));

  it('restarts the counter each period', async () => {
    await series({ docType: 'acc.journal', format: 'JV-{YY}{MM}-{###}', resetPolicy: 'monthly' });
    expect((await next('acc.journal', '2026-11-30')).number).toBe('JV-2611-001');
    expect((await next('acc.journal', '2026-11-30')).number).toBe('JV-2611-002');
    expect((await next('acc.journal', '2026-12-01')).number).toBe('JV-2612-001');
    // Back-dated documents continue their own period.
    expect((await next('acc.journal', '2026-11-02')).number).toBe('JV-2611-003');
  });

  it('prefers the branch series and fills {BR}; others fall back to the company series', async () => {
    await series({
      docType: 're.lease',
      format: '{PREFIX}-{BR}-{####}',
      resetPolicy: 'never',
      branchId: BR_DHK,
      startValue: 500,
    });
    await series({ docType: 're.lease', format: '{PREFIX}-{BR}-HQ-{####}', resetPolicy: 'never' });
    expect((await next('re.lease', '2026-12-04', { branchId: BR_DHK })).number).toBe('LS-DHK-0500');
    expect((await next('re.lease', '2026-12-04', { branchId: BR_DHK })).number).toBe('LS-DHK-0501');
    expect((await next('re.lease', '2026-12-04', { branchId: BR_CTG })).number).toBe(
      'LS-CTG-HQ-0001',
    );
    // {BR} without a branch: refused before any number is taken.
    await expect(next('re.lease', '2026-12-04')).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
      details: [{ path: 'branchId', code: 'required_by_number_format' }],
    });
    await expect(next('re.lease', '2026-12-04', { branchId: newId() })).rejects.toMatchObject({
      details: [{ path: 'branchId', code: 'not_found' }],
    });
    expect((await next('re.lease', '2026-12-04', { branchId: BR_CTG })).number).toBe(
      'LS-CTG-HQ-0002',
    );
  });

  it('refuses document types without an active series, or whose feature is off', async () => {
    // crm.quote: no prefix → unknown type or its feature is off.
    const err = await inT1((tx) =>
      numbering.next(tx, { companyId: CO, docType: 'crm.quote', date: '2026-12-04' }),
    ).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AppError);
    expect(err).toMatchObject({ code: 'INVALID_STATE', details: [{ code: 'no_number_series' }] });
    // A deactivated series is never used.
    const id = await series({
      docType: 'acc.journal',
      format: 'X-{###}',
      resetPolicy: 'never',
      companyId: CO,
      active: false,
    });
    expect((await next('acc.journal', '2026-12-05')).seriesId).not.toBe(id);
  });

  it('rejects a bad date', async () => {
    await expect(next('acc.journal', '2026-13-01')).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
    });
  });

  it('keeps tenants apart (RLS)', async () => {
    await series({
      docType: 're.money_receipt',
      format: 'MR-{FY}-{###}',
      resetPolicy: 'fiscal_yearly',
      companyId: CO2,
      tenantId: T2,
    });
    // Tenant 1 cannot use tenant 2's company series.
    await expect(
      inT1((tx) =>
        numbering.next(tx, { companyId: CO2, docType: 're.money_receipt', date: '2026-12-04' }),
      ),
    ).rejects.toMatchObject({ code: 'INVALID_STATE' });
    const issued = await inT1(
      (tx) =>
        numbering.next(tx, { companyId: CO2, docType: 're.money_receipt', date: '2026-12-04' }),
      T2,
    );
    expect(issued.number).toBe('MR-2627-001');
  });

  it('peeks without taking a number, and reports use', async () => {
    const id = await series({
      docType: 'acc.journal',
      format: 'PK-{YYYY}-{###}',
      resetPolicy: 'yearly',
      companyId: CO,
      active: false,
      startValue: 7,
    });
    const row = {
      id,
      tenantId: T1,
      docType: 'acc.journal',
      format: 'PK-{YYYY}-{###}',
      resetPolicy: 'yearly' as const,
      startValue: 7,
      companyCode: 'NX',
      fiscalYearStart: 7,
      fiscalYearLabel: 'long' as const,
    };
    const peek = await inT1((tx) => numbering.peek(tx, row, { date: '2026-12-04' }));
    expect(peek).toEqual({ number: 'PK-2026-007', value: 7, periodKey: '2026', lastValue: 0 });
    expect(await inT1((tx) => numbering.inUse(tx, id))).toBe(false);
  });

  it('gives drafts temporary numbers', async () => {
    const [a, b] = await inT1(async (tx) => [await numbering.draft(tx), await numbering.draft(tx)]);
    expect(a).toMatch(/^DRAFT-\d{6}$/);
    expect(Number(b.slice(6))).toBe(Number(a.slice(6)) + 1);
  });
});
