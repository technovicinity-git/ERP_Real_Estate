// CRM services (08-MODULES/crm.md; P5-05): duplicate leads by phone, lead → customer conversion,
// web lead capture with API keys, and the lead won by a confirmed booking (event from real_estate,
// wired by erp-worker). Customers are created through core_admin's public service.
import { createHash, randomBytes } from 'node:crypto';

import {
  AppError,
  type CreateCaptureKeyRequest,
  type LeadCaptureRequest,
  normalizePhone,
} from '@nexus/contracts';
import { type AuditAction, auditLog, newId, type RepoContext, type Transaction } from '@nexus/db';
import type { CoreAdminPublic } from '@nexus/module-core-admin';
import { and, eq, isNull, ne, sql } from 'drizzle-orm';

import { crmActivities, crmCaptureKeys, crmLeads } from './schema.js';

export interface CrmDeps {
  coreAdmin: CoreAdminPublic;
  now?: () => Date;
}

/** `nxl_` + 8-char prefix (shown in lists) + `_` + 32 random bytes (base64url). */
export const CAPTURE_KEY_PATTERN = /^nxl_[A-Za-z0-9]{8}_[A-Za-z0-9_-]{43}$/;
export const hashKey = (raw: string) => createHash('sha256').update(raw).digest('hex');

const companyOf = (repo: RepoContext) => {
  if (!repo.companyId) throw new AppError('BAD_REQUEST', 'Choose a company (X-Company-Id)');
  return repo.companyId;
};

export class CrmService {
  private readonly now: () => Date;

  constructor(private readonly deps: CrmDeps) {
    this.now = deps.now ?? (() => new Date());
  }

  private stamp(repo: RepoContext) {
    const now = this.now();
    return {
      id: newId(),
      tenantId: repo.tenantId,
      companyId: companyOf(repo),
      createdAt: now,
      createdBy: repo.userId,
      updatedAt: now,
      updatedBy: repo.userId,
    };
  }

  private async audit(
    repo: RepoContext,
    action: AuditAction,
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

  /** The live lead of the company with this phone (another one than `exceptId`). */
  async leadByPhone(repo: RepoContext, phone: string, exceptId?: string | null) {
    const normalized = normalizePhone(phone);
    if (!normalized) return null;
    const [row] = await repo.tx
      .select({ id: crmLeads.id, name: crmLeads.name, status: crmLeads.status })
      .from(crmLeads)
      .where(
        and(
          eq(crmLeads.companyId, companyOf(repo)),
          eq(crmLeads.phoneNormalized, normalized),
          isNull(crmLeads.deletedAt),
          exceptId ? ne(crmLeads.id, exceptId) : sql`true`,
        ),
      )
      .limit(1);
    return row ?? null;
  }

  /** 409 DUPLICATE (rule `duplicate_phone`) when another live lead has the phone. */
  async assertUniquePhone(repo: RepoContext, phone: string, exceptId?: string | null) {
    if (!normalizePhone(phone))
      throw new AppError('VALIDATION_FAILED', 'Enter a phone number like 01711-000000', {
        details: [{ path: 'phone', code: 'invalid', message: 'Enter a phone number' }],
      });
    const other = await this.leadByPhone(repo, phone, exceptId);
    if (other)
      throw new AppError('DUPLICATE', `${other.name} is already a lead with this phone`, {
        rule: 'duplicate_phone',
        details: [{ path: 'phone', code: 'duplicate_phone', message: other.id }],
      });
  }

  /**
   * Lead → customer (`crm.lead.convert`): links the customer with the same phone, or creates
   * one (core_admin). Idempotent: a converted lead returns its customer.
   */
  async convert(repo: RepoContext, leadId: string) {
    const [lead] = await repo.tx
      .select()
      .from(crmLeads)
      .where(
        and(
          eq(crmLeads.id, leadId),
          eq(crmLeads.companyId, companyOf(repo)),
          isNull(crmLeads.deletedAt),
        ),
      )
      .for('update');
    if (!lead) throw new AppError('NOT_FOUND', 'Lead not found');
    if (lead.partyId) return { leadId, partyId: lead.partyId, created: false };
    const [match] = await this.deps.coreAdmin.findParties(repo, { phone: lead.phone });
    const partyId =
      match?.id ??
      (
        await this.deps.coreAdmin.createParty(repo, {
          name: lead.name,
          phone: lead.phone,
          email: lead.email,
        })
      ).id;
    await repo.tx
      .update(crmLeads)
      .set({
        partyId,
        convertedAt: this.now(),
        updatedAt: this.now(),
        updatedBy: repo.userId,
        version: sql`${crmLeads.version} + 1`,
      })
      .where(eq(crmLeads.id, leadId));
    await this.audit(repo, 'update', 'crm.lead', leadId, { convertedTo: partyId, linked: !!match });
    return { leadId, partyId, created: !match };
  }

  /** A confirmed booking wins its lead (event `real_estate.booking.confirmed`). */
  async markWon(repo: RepoContext, input: { leadId: string; bookingId: string; partyId: string }) {
    const now = this.now();
    const won = await repo.tx
      .update(crmLeads)
      .set({
        status: 'won',
        wonAt: now,
        bookingId: input.bookingId,
        partyId: sql`coalesce(${crmLeads.partyId}, ${input.partyId}::uuid)`,
        updatedAt: now,
        version: sql`${crmLeads.version} + 1`,
      })
      .where(
        and(eq(crmLeads.id, input.leadId), isNull(crmLeads.deletedAt), ne(crmLeads.status, 'won')),
      )
      .returning({ id: crmLeads.id });
    if (!won.length) return false;
    await repo.tx.insert(crmActivities).values({
      ...this.stamp(repo),
      leadId: input.leadId,
      activityType: 'note',
      happenedAt: now,
      summary: 'Booking confirmed',
    });
    await this.audit(repo, 'transition', 'crm.lead', input.leadId, {
      to: 'won',
      bookingId: input.bookingId,
    });
    return true;
  }

  // ---------------------------------------------------------------- web lead capture

  /** A new capture key (`crm.capture_key.create`): the key is returned once, only its hash kept. */
  async createCaptureKey(repo: RepoContext, input: CreateCaptureKeyRequest) {
    const prefix = randomBytes(6).toString('base64url').replace(/[-_]/g, 'x').slice(0, 8);
    const key = `nxl_${prefix}_${randomBytes(32).toString('base64url')}`;
    const row = this.stamp(repo);
    await repo.tx.insert(crmCaptureKeys).values({
      ...row,
      label: input.label,
      keyPrefix: prefix,
      keyHash: hashKey(key),
      sourceId: input.sourceId ?? null,
    });
    await this.audit(repo, 'create', 'crm.capture_key', row.id, { label: input.label, prefix });
    return { id: row.id, key, prefix };
  }

  /** The active key for a raw key (tenant set, no company yet), or null. */
  async keyFor(tx: Transaction, raw: string) {
    if (!CAPTURE_KEY_PATTERN.test(raw)) return null;
    const [k] = await tx
      .select()
      .from(crmCaptureKeys)
      .where(
        and(
          eq(crmCaptureKeys.keyHash, hashKey(raw)),
          eq(crmCaptureKeys.active, true),
          isNull(crmCaptureKeys.deletedAt),
        ),
      );
    return k ?? null;
  }

  /**
   * A web enquiry: a new lead (source = the key's), or — same phone as a live lead — an activity
   * on that lead (`duplicate: true`), so nothing is lost and nothing is doubled.
   */
  async capture(
    repo: RepoContext,
    key: typeof crmCaptureKeys.$inferSelect,
    input: LeadCaptureRequest,
  ) {
    const now = this.now();
    await repo.tx
      .update(crmCaptureKeys)
      .set({ lastUsedAt: now, useCount: sql`${crmCaptureKeys.useCount} + 1` })
      .where(eq(crmCaptureKeys.id, key.id));
    const summary = [input.message, input.campaign ? `(${input.campaign})` : null]
      .filter(Boolean)
      .join(' ')
      .slice(0, 2000);
    const projectId = input.project
      ? ((
          await repo.tx.execute<{ id: string }>(
            sql`select id from re_projects where company_id = ${companyOf(repo)} and lower(code) = lower(${input.project}) and deleted_at is null limit 1`,
          )
        ).rows[0]?.id ?? null)
      : null;
    // Serialize enquiries of one phone (two posts of the same form at once).
    await repo.tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${`crm:${companyOf(repo)}:${normalizePhone(input.phone)}`}))`,
    );
    const existing = await this.leadByPhone(repo, input.phone);
    const leadId = existing?.id ?? newId();
    if (!existing) {
      await repo.tx.insert(crmLeads).values({
        ...this.stamp(repo),
        id: leadId,
        name: input.name,
        phone: input.phone,
        phoneNormalized: normalizePhone(input.phone)!,
        email: input.email || null,
        sourceId: key.sourceId,
        projectId,
        unitType: input.unitType ?? null,
        captureKeyId: key.id,
        nextFollowUp: now.toISOString().slice(0, 10),
      });
      await this.audit(repo, 'create', 'crm.lead', leadId, {
        via: key.keyPrefix,
        name: input.name,
      });
    }
    await repo.tx.insert(crmActivities).values({
      ...this.stamp(repo),
      leadId,
      activityType: 'web',
      happenedAt: now,
      summary: summary || 'Web enquiry',
    });
    return { leadId, duplicate: !!existing };
  }
}
