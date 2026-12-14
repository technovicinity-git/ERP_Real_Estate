// Getting a new client ready (P9-10, AC "new client configured in < 1 day").
// - Company profile: the request company's name, legal name, BIN/TIN, trade licence and address —
//   what every print shows. Optimistic lock on `version`; audited as `settings_change`.
// - Setup checklist: computed from data each time (nothing stored), so a step is done when the
//   thing exists, however it was made (screen, import, package). Steps of modules the license
//   doesn't have, and steps whose screen the user can't open, are left out. Record counts go
//   through the generic entity service, so they respect the user's row scope.
import {
  AppError,
  type CompanyAddress,
  type CompanyProfile,
  type SetupChecklistResponse,
  type SetupStep,
  type UpdateCompanyProfileRequest,
  UpdateCompanyProfileRequestSchema,
} from '@nexus/contracts';
import { can } from '@nexus/core-auth';
import {
  auditLog,
  companies,
  type Database,
  integrationProviders,
  numberSeries,
  roles,
  userCompanyAccess,
  userRoles,
  users,
  withTenant,
} from '@nexus/db';
import { and, count, eq, isNull, ne, sql } from 'drizzle-orm';
import type { Request } from 'express';

import type { EntityService } from '../entities/service.js';
import { inTransaction } from '../repo-context.js';

type Group = SetupStep['group'];

interface StepBase {
  key: string;
  group: Group;
  href: string;
  /** The user sees the step only with this permission (the screen's menu key). */
  permission: string;
  optional?: boolean;
}

/** Done when every listed entity has at least one record (the first one's count is shown). */
interface EntityStep extends StepBase {
  entities: string[];
}

/**
 * Steps backed by records of licensed modules. A step whose entity isn't in this installation's
 * metadata (module or feature off) is left out.
 */
export const ENTITY_STEPS: readonly EntityStep[] = [
  {
    key: 'books',
    group: 'accounting',
    href: '/accounting/periods',
    permission: 'menu.acc.periods',
    entities: ['accounting.fiscal_year', 'accounting.account'],
  },
  {
    key: 'bank_accounts',
    group: 'accounting',
    href: '/e/accounting/bank_account',
    permission: 'menu.acc.banks',
    entities: ['accounting.bank_account'],
  },
  {
    key: 'projects',
    group: 'sales',
    href: '/e/real_estate/project',
    permission: 'menu.re.projects',
    entities: ['real_estate.project'],
  },
  {
    key: 'units',
    group: 'sales',
    href: '/real-estate/availability',
    permission: 'menu.re.units',
    entities: ['real_estate.unit'],
  },
  {
    key: 'price_lists',
    group: 'sales',
    href: '/e/real_estate/price_list',
    permission: 'menu.re.price_lists',
    entities: ['real_estate.price_list'],
  },
  {
    key: 'payment_plans',
    group: 'sales',
    href: '/e/real_estate/payment_plan',
    permission: 'menu.re.payment_plans',
    entities: ['real_estate.payment_plan'],
  },
  {
    key: 'lead_sources',
    group: 'sales',
    href: '/e/crm/source',
    permission: 'menu.crm.sources',
    entities: ['crm.source'],
    optional: true,
  },
];

export interface SetupServiceDeps {
  db: Database;
  entities: EntityService;
  /** Numbered document types of the licensed modules (each needs a series per company). */
  documentTypes: () => readonly { key: string }[];
  now?: () => Date;
}

function profileOf(row: typeof companies.$inferSelect): CompanyProfile {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    legalName: row.legalName,
    bin: row.bin,
    tin: row.tin,
    tradeLicense: row.tradeLicense,
    address: addressOf(row.address),
    baseCurrency: row.baseCurrency,
    fiscalYearStart: row.fiscalYearStart,
    version: row.version,
  };
}

/** The stored address, or null when it isn't the profile's shape (older free-form data). */
function addressOf(value: unknown): CompanyAddress | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as Record<string, unknown>;
  if (typeof v['line1'] !== 'string' || !v['line1']) return null;
  const s = (k: string) => (typeof v[k] === 'string' && v[k] ? v[k] : null);
  return {
    line1: v['line1'],
    line2: s('line2'),
    city: s('city'),
    postcode: s('postcode'),
    phone: s('phone'),
    email: s('email'),
  };
}

/** One line for prints: "House 12, Road 5, Dhaka 1209". */
export function formatAddress(value: unknown): string | null {
  const a = addressOf(value);
  if (!a) return typeof value === 'string' ? value : null;
  const cityLine = [a.city, a.postcode].filter(Boolean).join(' ');
  return [a.line1, a.line2, cityLine].filter(Boolean).join(', ');
}

/** The company's phone and e-mail for prints (`{{company.phone}}`). */
export function contactOf(value: unknown): { phone: string | null; email: string | null } {
  const a = addressOf(value);
  return { phone: a?.phone ?? null, email: a?.email ?? null };
}

export class SetupService {
  constructor(private readonly deps: SetupServiceDeps) {}

  private now() {
    return this.deps.now?.() ?? new Date();
  }

  // ------------------------------------------------------------ company profile

  async company(req: Request): Promise<CompanyProfile> {
    return inTransaction(req, this.deps.db, {}, async (repo) => {
      if (!repo.companyId) throw new AppError('BAD_REQUEST', 'Choose a company first');
      const [row] = await repo.tx
        .select()
        .from(companies)
        .where(and(eq(companies.id, repo.companyId), isNull(companies.deletedAt)));
      if (!row) throw new AppError('NOT_FOUND', 'Company not found');
      return profileOf(row);
    });
  }

  async updateCompany(req: Request, input: UpdateCompanyProfileRequest): Promise<CompanyProfile> {
    const body = UpdateCompanyProfileRequestSchema.parse(input);
    return inTransaction(req, this.deps.db, {}, async (repo) => {
      if (!repo.companyId) throw new AppError('BAD_REQUEST', 'Choose a company first');
      const [row] = await repo.tx
        .select()
        .from(companies)
        .where(and(eq(companies.id, repo.companyId), isNull(companies.deletedAt)))
        .for('update');
      if (!row) throw new AppError('NOT_FOUND', 'Company not found');
      if (row.version !== body.version)
        throw new AppError(
          'VERSION_CONFLICT',
          'Someone else changed the company; reload and try again',
        );
      const next = {
        name: body.name,
        legalName: body.legalName,
        bin: body.bin,
        tin: body.tin,
        tradeLicense: body.tradeLicense,
        address: body.address,
      };
      const [saved] = await repo.tx
        .update(companies)
        .set({
          ...next,
          updatedAt: this.now(),
          updatedBy: repo.userId,
          version: sql`${companies.version} + 1`,
        })
        .where(eq(companies.id, row.id))
        .returning();
      await repo.tx.insert(auditLog).values({
        tenantId: repo.tenantId,
        companyId: row.id,
        userId: repo.userId,
        action: 'settings_change',
        entity: 'core.company',
        recordId: row.id,
        before: {
          name: row.name,
          legalName: row.legalName,
          bin: row.bin,
          tin: row.tin,
          tradeLicense: row.tradeLicense,
          address: row.address,
        },
        after: next,
        ip: repo.meta?.ip ?? null,
        userAgent: repo.meta?.userAgent?.slice(0, 512) ?? null,
        requestId: repo.meta?.requestId ?? null,
      });
      return profileOf(saved!);
    });
  }

  // ------------------------------------------------------------ checklist

  async checklist(req: Request): Promise<SetupChecklistResponse> {
    const access = await req.ctx.access();
    const allowed = (key: string) =>
      access !== null && can(access, key, { ignoreLimits: true }).allowed;
    const steps: SetupStep[] = [];
    const core = await this.coreFacts(req);

    const push = (
      key: string,
      group: Group,
      href: string,
      permission: string,
      done: boolean,
      extra: { optional?: boolean; count?: number | null } = {},
    ) => {
      if (!allowed(permission)) return;
      steps.push({
        key,
        group,
        href,
        done,
        optional: extra.optional ?? false,
        count: extra.count ?? null,
      });
    };

    push('company', 'company', '/admin/company', 'menu.admin.company', core.companyComplete);
    push('users', 'access', '/admin/users', 'menu.admin.users', core.users > 0, {
      count: core.users,
    });
    push(
      'roles',
      'access',
      '/admin/users',
      'menu.admin.users',
      core.users > 0 && core.usersWithoutRole === 0,
      { count: core.usersWithoutRole },
    );

    const models = await this.deps.entities.models(req.ctx.tenantId!);
    for (const step of ENTITY_STEPS) {
      if (!step.entities.every((e) => models.find(e)) || !allowed(step.permission)) continue;
      const counts: number[] = [];
      try {
        for (const e of step.entities) {
          const list = await this.deps.entities.list(req, e, { page: 1, pageSize: 1 });
          counts.push(list.meta.total);
        }
      } catch (error) {
        // No read permission on the records: the user can't judge this step.
        if (error instanceof AppError && error.code === 'FORBIDDEN') continue;
        throw error;
      }
      push(
        step.key,
        step.group,
        step.href,
        step.permission,
        counts.every((c) => c > 0),
        {
          count: counts[0] ?? 0,
          ...(step.optional ? { optional: true } : {}),
        },
      );
    }

    push(
      'number_series',
      'company',
      '/admin/number-series',
      'menu.admin.number_series',
      core.missingSeries === 0,
      { count: core.missingSeries },
    );
    push('sms', 'messaging', '/admin/integrations', 'menu.admin.integrations', core.sms, {
      optional: true,
    });
    push('email', 'messaging', '/admin/integrations', 'menu.admin.integrations', core.email, {
      optional: true,
    });

    const required = steps.filter((s) => !s.optional);
    return {
      steps,
      done: required.filter((s) => s.done).length,
      total: required.length,
    };
  }

  /** Facts from core tables, in one tenant transaction. */
  private async coreFacts(req: Request) {
    const tenantId = req.ctx.tenantId;
    if (!tenantId) throw new AppError('UNAUTHENTICATED', 'Sign in to continue');
    const companyId = req.ctx.companyId;
    const types = this.deps.documentTypes().map((d) => d.key);
    return withTenant({ db: this.deps.db, tenantId }, async (tx) => {
      const [company] = companyId
        ? await tx.select().from(companies).where(eq(companies.id, companyId))
        : [];
      // Working users of this company other than the super admins (the installer's admin).
      const staff = await tx
        .select({
          id: users.id,
          roles: sql<number>`(
            select count(*)::int from ${userRoles} ur join ${roles} r on r.id = ur.role_id
            where ur.user_id = users.id and not r.is_super_admin and r.deleted_at is null
              and (ur.company_id is null or ur.company_id = ${companyId ?? null}::uuid)
          )`,
        })
        .from(users)
        .where(
          and(
            isNull(users.deletedAt),
            eq(users.status, 'active'),
            ne(users.kind, 'member'),
            sql`not exists (
              select 1 from ${userRoles} ur join ${roles} r on r.id = ur.role_id
              where ur.user_id = ${users.id} and r.is_super_admin
            )`,
            companyId
              ? sql`exists (select 1 from ${userCompanyAccess} uca
                  where uca.user_id = ${users.id} and uca.company_id = ${companyId}::uuid)`
              : sql`true`,
          ),
        );
      const series = companyId
        ? await tx
            .selectDistinct({ docType: numberSeries.docType })
            .from(numberSeries)
            .where(
              and(
                eq(numberSeries.companyId, companyId),
                eq(numberSeries.active, true),
                isNull(numberSeries.deletedAt),
              ),
            )
        : [];
      const have = new Set(series.map((s) => s.docType));
      const providers = await tx
        .select({ channel: integrationProviders.channel, n: count() })
        .from(integrationProviders)
        .where(and(eq(integrationProviders.enabled, true), isNull(integrationProviders.deletedAt)))
        .groupBy(integrationProviders.channel);
      const channels = new Set(providers.filter((p) => p.n > 0).map((p) => p.channel));
      return {
        companyComplete: Boolean(
          company &&
          company.legalName &&
          (company.bin || company.tin) &&
          addressOf(company.address),
        ),
        users: staff.length,
        usersWithoutRole: staff.filter((u) => Number(u.roles) === 0).length,
        missingSeries: types.filter((t) => !have.has(t)).length,
        sms: channels.has('sms'),
        email: channels.has('email'),
      };
    });
  }
}
