// What the payments services share (P8-04, P8-05): entity and document type keys, posting account
// mappings, the structural ports of what payments builds on (real estate's collections,
// accounting, messaging, the integration secret box — AGENTS §3 rule 14) and small helpers.
import { AppError, type CreateCollectionRequest } from '@nexus/contracts';
import { auditLog, type RepoContext, type Transaction } from '@nexus/db';

import type { FetchLike } from './sslcommerz.js';

export const MODULE = 'payments_sslcommerz';

export const ENTITIES = {
  link: 'payments_sslcommerz.link',
  transaction: 'payments_sslcommerz.transaction',
  settlement: 'payments_sslcommerz.settlement',
  settlementLine: 'payments_sslcommerz.settlement_line',
  gateway: 'payments_sslcommerz.gateway',
} as const;

export const DOC_TYPES = { settlement: 'pay.settlement' } as const;

/** Posting accounts (manifest `accountMappings`; company chart template defaults). */
export const PAY_MAPPINGS = {
  clearing: 'pay.gateway_clearing',
  charges: 'pay.gateway_charges',
} as const;

/** The SMS a customer gets with a payment link (message template, editable by the client). */
export const LINK_TEMPLATE = 'pay.link';

/** What real estate's collections give payments (structural; erp-api wires CollectionService). */
export interface CollectionsPort {
  payable(
    repo: RepoContext,
    bookingId: string,
  ): Promise<{
    bookingId: string;
    saleId: string | null;
    docNo: string | null;
    reason: string | null;
    customer: {
      id: string;
      name: string;
      phone: string | null;
      email: string | null;
      address: string | null;
    } | null;
    unitCode: string;
    project: { id: string; name: string; nameBn: string | null };
    dues: {
      dueType: string;
      chargeKey: string | null;
      label: string | null;
      partNo: number;
      partCount: number;
      dueDate: string;
      left: string;
    }[];
    dueNow: string;
    nextDue: { date: string; amount: string } | null;
    outstanding: string;
  }>;
  receive(
    repo: RepoContext,
    input: CreateCollectionRequest,
    idempotencyKey?: string | null,
  ): Promise<{ detail: { id: string; docNo: string } }>;
}

/** accounting's public service (structural). */
export interface AccountingPort {
  post(
    repo: RepoContext,
    draft: {
      voucherType: 'journal';
      postingDate: string;
      narration?: string | null;
      sourceEntity?: string | null;
      sourceId?: string | null;
      lines: {
        accountId: string;
        partyId?: string | null;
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

/** Queues an SMS through the client's providers (structural; erp-api's messaging). */
export interface MessagePort {
  queue(
    repo: RepoContext,
    input: {
      channel: 'sms';
      to: string;
      template: string;
      vars: Record<string, string>;
      locale: 'en' | 'bn';
      entity: string;
      recordId: string;
    },
  ): Promise<string>;
}

/** Seals provider secrets at rest (core-messaging's IntegrationSecretBox, structural). */
export interface SecretBox {
  seal(tenantId: string, providerId: string, values: Record<string, string>): string | null;
  open(tenantId: string, providerId: string, sealed: string | null): Record<string, string>;
}

export interface NumberIssuer {
  next(
    tx: Transaction,
    input: { companyId: string; docType: string; date?: string },
  ): Promise<{ number: string }>;
}

export interface PaymentDeps {
  collections: CollectionsPort;
  accounting: AccountingPort;
  numbering: NumberIssuer;
  secrets: SecretBox;
  messages?: MessagePort;
  /** The gateway's HTTP calls (tests answer for SSLCommerz). */
  fetch?: FetchLike;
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
export const invalid = (path: string, code: string, message: string) =>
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

/** Today in Bangladesh (business dates). */
export const todayDhaka = (now: Date) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka' }).format(now);
