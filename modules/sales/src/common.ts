// What the sales services share (P7-06): entity and document type keys, posting account mappings,
// settings keys, the structural ports of the modules sales builds on (AGENTS §3 rule 14) and the
// small helpers every service uses.
import { AppError, Decimal } from '@nexus/contracts';
import { auditLog, type RepoContext, type Transaction } from '@nexus/db';

export const ENTITIES = {
  priceList: 'sales.price_list',
  priceListItem: 'sales.price_list_item',
  quotation: 'sales.quotation',
  quotationLine: 'sales.quotation_line',
  invoice: 'sales.invoice',
  invoiceLine: 'sales.invoice_line',
  creditNote: 'sales.credit_note',
  creditNoteLine: 'sales.credit_note_line',
  receipt: 'sales.receipt',
  receiptAllocation: 'sales.receipt_allocation',
} as const;

export const DOC_TYPES = {
  quotation: 'sal.quotation',
  invoice: 'sal.invoice',
  creditNote: 'sal.credit_note',
  receipt: 'sal.receipt',
} as const;

/** Posting accounts (manifest `accountMappings`; company chart template defaults). */
export const SALES_MAPPINGS = {
  receivable: 'sal.receivable',
  revenue: 'sal.revenue',
  vatOutput: 'sal.vat_output',
  cogs: 'sal.cogs',
  vdsReceivable: 'sal.vds_receivable',
  aitReceivable: 'sal.ait_receivable',
  /** Declared by inventory: the stock account (on the warehouse's cost centre). */
  stock: 'inv.stock',
} as const;

export const SALES_SETTINGS = {
  /** VAT % on new lines with no price list VAT (BD standard rate 15). */
  defaultVat: 'sales.default_vat_pct',
  /** Days after the invoice date it falls due when no due date is given. */
  paymentTerms: 'sales.payment_terms_days',
} as const;

/** Party types an invoice may be made out to. */
export const CUSTOMER_TYPES = ['customer', 'other'] as const;

/** inventory's public item, unit and warehouse reads (structural). */
export interface InventoryPort {
  item(
    repo: RepoContext,
    itemId: string,
    options?: { active?: boolean },
  ): Promise<{
    id: string;
    code: string;
    name: string;
    baseUomId: string;
    active: boolean;
    /** stock · non_stock · service */
    itemType: string;
  }>;
  quantity(
    repo: RepoContext,
    item: { id: string; code: string; baseUomId: string },
    uomId: string | null | undefined,
    qty: string,
    path?: string,
  ): Promise<{ baseQty: string; factor: string; uom: string }>;
  unit(
    repo: RepoContext,
    item: { id: string; code: string; baseUomId: string },
    uomId: string | null | undefined,
  ): Promise<{ factor: string; wholeOnly: boolean; code: string }>;
  warehouse(
    repo: RepoContext,
    id: string,
    options?: { active?: boolean },
  ): Promise<{
    id: string;
    code: string;
    name: string;
    address: string | null;
    active: boolean;
    costCenterId: string;
    kind: string;
  }>;
}

/** inventory's stock ledger (structural): sales issue stock and take returns back. */
export interface StockPort {
  post(
    repo: RepoContext,
    moves: readonly {
      date: string;
      kind: 'issue' | 'return_in';
      warehouseId: string;
      itemId: string;
      qty: string;
      value?: string;
      path?: string;
      costCenterId?: string | null;
      source: { entity: string; id: string; lineId?: string | null; no?: string | null };
      note?: string | null;
    }[],
  ): Promise<readonly { value: string }[]>;
  reverse(
    repo: RepoContext,
    source: { entity: string; id: string },
    options?: { date?: string; note?: string | null },
  ): Promise<unknown>;
}

/** accounting's public service (structural). */
export interface AccountingPort {
  post(
    repo: RepoContext,
    draft: {
      voucherType: 'journal';
      postingDate: string;
      narration?: string | null;
      partyId?: string | null;
      sourceEntity?: string | null;
      sourceId?: string | null;
      lines: {
        accountId: string;
        partyId?: string | null;
        costCenterId?: string | null;
        debit?: string | null;
        credit?: string | null;
        narration?: string | null;
      }[];
    },
  ): Promise<{ voucherId: string; docNo: string }>;
  reverse(
    repo: RepoContext,
    voucherId: string,
    reason: string,
  ): Promise<{ reversalId: string; docNo: string }>;
  mapping(repo: RepoContext, key: string): Promise<string>;
  accountNames(
    repo: RepoContext,
    ids: readonly string[],
  ): Promise<Map<string, { code: string; name: string; nameBn: string | null }>>;
  cashBankAccounts(
    repo: RepoContext,
  ): Promise<{ id: string; code: string; name: string; nameBn: string | null }[]>;
}

/** core_admin's public party and cost centre reads (structural). */
export interface PartyPort {
  party(
    repo: RepoContext,
    id: string,
  ): Promise<{
    id: string;
    code: string;
    name: string;
    nameBn: string | null;
    partyType: string;
    phone: string | null;
    email: string | null;
    address: string | null;
    tin: string | null;
    bin: string | null;
    active: boolean;
  } | null>;
  costCenter(
    repo: RepoContext,
    id: string,
  ): Promise<{ id: string; code: string; name: string; nameBn: string | null } | null>;
}

export interface NumberIssuer {
  next(
    tx: Transaction,
    input: { companyId: string; docType: string; date?: string },
  ): Promise<{ number: string }>;
}

export interface SalesDeps {
  inventory: InventoryPort;
  stock: StockPort;
  accounting: AccountingPort;
  parties: PartyPort;
  numbering: NumberIssuer;
  /** Settings in force for a tenant. */
  settings?: (tenantId: string) => Promise<Record<string, unknown>>;
  now?: () => Date;
}

export interface TransitionHookContext {
  repo: RepoContext;
  entity: string;
  recordId: string;
  record: Record<string, unknown>;
  workflow: string;
  transition: string;
  comment: string | null;
}

export const rule = (code: string, message: string, path?: string) =>
  new AppError('BUSINESS_RULE', message, {
    rule: code,
    ...(path ? { details: [{ path, code, message }] } : {}),
  });
export const notFound = (what: string) => new AppError('NOT_FOUND', `${what} not found`);

export function companyOf(repo: RepoContext): string {
  if (!repo.companyId) throw new AppError('BAD_REQUEST', 'Choose a company (X-Company-Id)');
  return repo.companyId;
}

export async function audit(
  repo: RepoContext,
  action: 'create' | 'update' | 'transition',
  entity: string,
  recordId: string,
  after: Record<string, unknown>,
) {
  await repo.tx.insert(auditLog).values({
    tenantId: repo.tenantId,
    companyId: repo.companyId,
    userId: repo.userId,
    action,
    entity,
    recordId,
    before: null,
    after,
    diff: null,
    ip: repo.meta?.ip ?? null,
    userAgent: repo.meta?.userAgent?.slice(0, 512) ?? null,
    requestId: repo.meta?.requestId ?? null,
  });
}

export const stamp = (repo: RepoContext) => ({
  tenantId: repo.tenantId,
  companyId: companyOf(repo),
  createdBy: repo.userId,
  updatedBy: repo.userId,
});
export const touched = (repo: RepoContext) => ({ updatedAt: new Date(), updatedBy: repo.userId });

export const addDays = (date: string, days: number) => {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

/** A percentage setting (0–100), else the fallback. */
export function pctSetting(value: unknown, fallback: string): string {
  const raw = typeof value === 'number' || typeof value === 'string' ? String(value) : '';
  try {
    const d = new Decimal(raw || fallback);
    return d.isFinite() && d.gte(0) && d.lte(100) ? d.toFixed(2) : new Decimal(fallback).toFixed(2);
  } catch {
    return new Decimal(fallback).toFixed(2);
  }
}

/** A whole number of days setting (0–365), else the fallback. */
export function daysSetting(value: unknown, fallback: number): number {
  const n = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN;
  return Number.isInteger(n) && n >= 0 && n <= 365 ? n : fallback;
}

export const str = (v: unknown) => (typeof v === 'string' && v ? v : null);
/** A number field as text (absent or not a number → null). */
export const numText = (v: unknown) =>
  typeof v === 'string' || typeof v === 'number' ? String(v) : null;
