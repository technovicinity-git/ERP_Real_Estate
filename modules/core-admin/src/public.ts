// core_admin's public service for other modules (AGENTS §3 rule 14): modules never write the shared
// master tables themselves. A real-estate project gets its own cost centre (real-estate §2.1).
import { newId, type RepoContext } from '@nexus/db';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { boolean, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

const costCenters = pgTable('cost_centers', {
  id: uuid('id').primaryKey(),
  tenantId: uuid('tenant_id').notNull(),
  companyId: uuid('company_id').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  createdBy: uuid('created_by'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
  updatedBy: uuid('updated_by'),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
  code: text('code').notNull(),
  name: text('name').notNull(),
  nameBn: text('name_bn'),
  ccType: text('cc_type').notNull(),
});

export interface CostCenterInput {
  code: string;
  name: string;
  nameBn?: string | null;
  ccType?: 'project' | 'department' | 'branch' | 'other';
}

export interface CoreAdminPublic {
  /**
   * The company's cost centre with this code, created when missing (idempotent). Returns its
   * id. A cost centre keeps its own name once created (the client may rename it).
   */
  ensureCostCenter(repo: RepoContext, input: CostCenterInput): Promise<string>;
  /** The company's live cost centre (code and names), or null (P6-06: work orders show it). */
  costCenter(
    repo: RepoContext,
    id: string,
  ): Promise<{ id: string; code: string; name: string; nameBn: string | null } | null>;
  /**
   * Creates a party (customer by default) with the next `CUS-000001` style code. The caller
   * checked the permission (`core.party.create`) and writes the audit entry.
   */
  createParty(repo: RepoContext, input: PartyInput): Promise<{ id: string; code: string }>;
  /** Live parties with the same phone (last 10 digits) or NID (digits): the duplicate check. */
  findParties(
    repo: RepoContext,
    input: { phone?: string | null; nid?: string | null },
  ): Promise<PartyMatch[]>;
  /**
   * A party's contact details (phone, e-mail, address), e.g. a member editing their own in the
   * portal (P5b-12). Returns what changed (before/after) for the caller's audit entry.
   */
  updateContact(
    repo: RepoContext,
    partyId: string,
    input: { phone?: string | null; email?: string | null; address?: string | null },
  ): Promise<{ before: Record<string, string | null>; after: Record<string, string | null> }>;
  /** A live party (e.g. the supplier of a purchase order), or null. */
  party(repo: RepoContext, partyId: string): Promise<PartySummary | null>;
}

export interface PartySummary {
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
}

const costCenterHelpers = {
  async costCenter(repo, id) {
    if (!repo.companyId) return null;
    const [cc] = await repo.tx
      .select({
        id: costCenters.id,
        code: costCenters.code,
        name: costCenters.name,
        nameBn: costCenters.nameBn,
      })
      .from(costCenters)
      .where(
        and(
          eq(costCenters.id, id),
          eq(costCenters.companyId, repo.companyId),
          isNull(costCenters.deletedAt),
        ),
      );
    return cc ?? null;
  },
  async ensureCostCenter(repo, input) {
    if (!repo.companyId) throw new Error('ensureCostCenter needs a company');
    const [found] = await repo.tx
      .select({ id: costCenters.id })
      .from(costCenters)
      .where(
        and(
          eq(costCenters.companyId, repo.companyId),
          sql`lower(${costCenters.code}) = lower(${input.code})`,
          isNull(costCenters.deletedAt),
        ),
      )
      .limit(1);
    if (found) return found.id;
    const id = newId();
    const now = new Date();
    await repo.tx.insert(costCenters).values({
      id,
      tenantId: repo.tenantId,
      companyId: repo.companyId,
      createdAt: now,
      createdBy: repo.userId,
      updatedAt: now,
      updatedBy: repo.userId,
      code: input.code,
      name: input.name,
      nameBn: input.nameBn ?? null,
      ccType: input.ccType ?? 'project',
    });
    return id;
  },
} satisfies Pick<CoreAdminPublic, 'ensureCostCenter' | 'costCenter'>;

const parties = pgTable('parties', {
  id: uuid('id').primaryKey(),
  tenantId: uuid('tenant_id').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  createdBy: uuid('created_by'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
  updatedBy: uuid('updated_by'),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
  code: text('code').notNull(),
  name: text('name').notNull(),
  nameBn: text('name_bn'),
  partyType: text('party_type').notNull(),
  phone: text('phone'),
  email: text('email'),
  nid: text('nid'),
  tin: text('tin'),
  bin: text('bin'),
  address: text('address'),
  active: boolean('active').notNull().default(true),
});

export interface PartyInput {
  name: string;
  nameBn?: string | null;
  partyType?: 'customer' | 'landowner' | 'agent' | 'member' | 'employee' | 'other';
  phone?: string | null;
  email?: string | null;
  nid?: string | null;
  address?: string | null;
}

export interface PartyMatch {
  id: string;
  code: string;
  name: string;
  phone: string | null;
  nid: string | null;
  matchedOn: 'phone' | 'nid';
}

/** Digits of a phone number for comparison (`+880 1711-000000` → `8801711000000`). */
const digits = (v: string) => v.replace(/\D/g, '');
/** A Bangladesh mobile number's last 10 digits identify it (`01711…` = `+8801711…`). */
const phoneTail = (v: string) => digits(v).slice(-10);

const partyHelpers = {
  async updateContact(
    repo: RepoContext,
    partyId: string,
    input: { phone?: string | null; email?: string | null; address?: string | null },
  ) {
    const [p] = await repo.tx
      .select({ phone: parties.phone, email: parties.email, address: parties.address })
      .from(parties)
      .where(and(eq(parties.id, partyId), isNull(parties.deletedAt)))
      .for('update');
    if (!p) throw new Error('Party not found');
    const after = {
      phone: input.phone !== undefined ? input.phone : p.phone,
      email: input.email !== undefined ? input.email : p.email,
      address: input.address !== undefined ? input.address : p.address,
    };
    await repo.tx
      .update(parties)
      .set({ ...after, updatedAt: new Date(), updatedBy: repo.userId })
      .where(eq(parties.id, partyId));
    return { before: { ...p }, after };
  },

  async createParty(repo: RepoContext, input: PartyInput): Promise<{ id: string; code: string }> {
    const type = input.partyType ?? 'customer';
    const prefix = type === 'customer' ? 'CUS' : type.slice(0, 3).toUpperCase();
    const rows = await repo.tx.execute<{ n: number | null }>(
      sql`select max(substring(code from ${`^${prefix}-([0-9]+)$`})::int) as n from parties where code ~ ${`^${prefix}-[0-9]+$`}`,
    );
    const code = `${prefix}-${String((rows.rows[0]?.n ?? 0) + 1).padStart(6, '0')}`;
    const id = newId();
    const now = new Date();
    await repo.tx.insert(parties).values({
      id,
      tenantId: repo.tenantId,
      createdAt: now,
      createdBy: repo.userId,
      updatedAt: now,
      updatedBy: repo.userId,
      code,
      name: input.name,
      nameBn: input.nameBn ?? null,
      partyType: type,
      phone: input.phone ?? null,
      email: input.email ?? null,
      nid: input.nid ?? null,
      address: input.address ?? null,
    });
    return { id, code };
  },

  async findParties(
    repo: RepoContext,
    input: { phone?: string | null; nid?: string | null },
  ): Promise<PartyMatch[]> {
    const phone = input.phone ? phoneTail(input.phone) : '';
    const nid = input.nid ? digits(input.nid) : '';
    if (phone.length < 10 && nid.length < 10) return [];
    const rows = await repo.tx
      .select({
        id: parties.id,
        code: parties.code,
        name: parties.name,
        phone: parties.phone,
        nid: parties.nid,
      })
      .from(parties)
      .where(
        and(
          isNull(parties.deletedAt),
          sql`(${phone.length >= 10} and right(regexp_replace(coalesce(${parties.phone}, ''), '[^0-9]', '', 'g'), 10) = ${phone})
           or (${nid.length >= 10} and regexp_replace(coalesce(${parties.nid}, ''), '[^0-9]', '', 'g') = ${nid})`,
        ),
      )
      .limit(10);
    return rows.map((r) => ({
      ...r,
      matchedOn: nid.length >= 10 && r.nid && digits(r.nid) === nid ? 'nid' : 'phone',
    }));
  },

  async party(repo: RepoContext, partyId: string): Promise<PartySummary | null> {
    const [p] = await repo.tx
      .select({
        id: parties.id,
        code: parties.code,
        name: parties.name,
        nameBn: parties.nameBn,
        partyType: parties.partyType,
        phone: parties.phone,
        email: parties.email,
        address: parties.address,
        tin: parties.tin,
        bin: parties.bin,
        active: parties.active,
      })
      .from(parties)
      .where(and(eq(parties.id, partyId), isNull(parties.deletedAt)));
    return p ?? null;
  },
} satisfies Pick<CoreAdminPublic, 'createParty' | 'findParties' | 'updateContact' | 'party'>;

export const coreAdminPublic: CoreAdminPublic = { ...costCenterHelpers, ...partyHelpers };
