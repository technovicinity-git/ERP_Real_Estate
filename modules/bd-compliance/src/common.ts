// What the BD compliance services share (P8-01, P8-03): entity and document type keys, posting
// account mappings, settings keys, the structural ports of the modules it builds on (AGENTS §3
// rule 14) and the small helpers every service uses.
import { AppError, Decimal } from '@nexus/contracts';
import { auditLog, type RepoContext, type Transaction } from '@nexus/db';

export const MODULE = 'bd_compliance';

export const ENTITIES = {
  vatRate: 'bd_compliance.vat_rate',
  withholdingRate: 'bd_compliance.withholding_rate',
  withholdingSlab: 'bd_compliance.withholding_slab',
  taxProfile: 'bd_compliance.tax_profile',
  withholding: 'bd_compliance.withholding',
  deposit: 'bd_compliance.tax_deposit',
  depositLine: 'bd_compliance.tax_deposit_line',
  certificate: 'bd_compliance.certificate',
  certificateLine: 'bd_compliance.certificate_line',
} as const;

export const DOC_TYPES = {
  deposit: 'bd.tax_deposit',
  certificate: 'bd.certificate',
} as const;

/** Posting accounts (manifest `accountMappings`; company chart template defaults). */
export const BD_MAPPINGS = {
  vdsPayable: 'bd.vds_payable',
  tdsPayable: 'bd.tds_payable',
} as const;

export const BD_SETTINGS = {
  /** How property sales carry VAT: `added` on top of the price, or `none`. */
  propertyVat: 'bd_compliance.property_vat',
} as const;
export const PROPERTY_VAT_MODES = ['added', 'none'] as const;
export type PropertyVatMode = (typeof PROPERTY_VAT_MODES)[number];

export const WITHHOLDING_KINDS = ['vds', 'tds'] as const;
export type WithholdingKind = (typeof WITHHOLDING_KINDS)[number];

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
  cashBankAccounts(
    repo: RepoContext,
  ): Promise<{ id: string; code: string; name: string; nameBn: string | null }[]>;
}

/** core_admin's public party reads (structural). */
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
}

export interface NumberIssuer {
  next(
    tx: Transaction,
    input: { companyId: string; docType: string; date?: string },
  ): Promise<{ number: string }>;
}

export interface BdDeps {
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
export const fieldError = (path: string, code: string, message: string) =>
  new AppError('VALIDATION_FAILED', message, { details: [{ path, code, message }] });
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

export const str = (v: unknown): string | null =>
  typeof v === 'string' && v.trim() ? v.trim() : null;
export const dateOf = (v: unknown): string | null =>
  typeof v === 'string' && v
    ? v.slice(0, 10)
    : v instanceof Date
      ? v.toISOString().slice(0, 10)
      : null;
export const numText = (v: unknown): string | null => {
  if (typeof v !== 'string' && typeof v !== 'number') return null;
  try {
    const d = new Decimal(v);
    return d.isFinite() ? d.toString() : null;
  } catch {
    return null;
  }
};
export const money = (v: string | number | Decimal) =>
  new Decimal(v).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2);
