// Portal access of a group-housing member, from the office (P5b-12, 09 §1.1): invite (creates the
// member's user — kind `member`, their party, access to the company and only the "Member portal"
// role, whose grants are the `gh.portal.*` keys with scope `self` — and sends a single-use link),
// re-invite (a new link; re-enables a disabled account) and disable (sign-in refused, sessions
// ended). The member sets their own password from the link (POST /auth/invitation/accept).
import { randomBytes } from 'node:crypto';

import {
  AppError,
  type PortalAccess,
  PortalAccessSchema,
  PortalInviteResponseSchema,
} from '@nexus/contracts';
import { hashPassword } from '@nexus/core-auth';
import {
  type Database,
  newId,
  type RepoContext,
  rolePermissions,
  roles,
  sessions,
  userCompanyAccess,
  userRoles,
  users,
} from '@nexus/db';
import type { GroupHousingService } from '@nexus/module-group-housing';
import { and, eq, isNull, ne, sql } from 'drizzle-orm';
import { type Request, Router } from 'express';
import { z } from 'zod';

import { INVITATION_DAYS, type InvitationService } from '../auth/invitations.js';
import { requirePermission } from '../rbac/http.js';
import { inTransaction } from '../repo-context.js';

/** The member portal's permission set (all scope `self`, 09 §2.3). */
export const PORTAL_PERMISSIONS = [
  'gh.portal.account.read',
  'gh.portal.account.update',
  'gh.portal.installments.read',
  'gh.portal.apartment.read',
  'gh.portal.progress.read',
  'gh.portal.pay',
] as const;
export const PORTAL_ROLE = 'member_portal';
export const INVITATION_TEMPLATE = 'gh.portal_invitation';

export interface PortalAccessDeps {
  db: Database;
  invitations: InvitationService;
  groupHousing: GroupHousingService;
  messages?: {
    queue(
      repo: RepoContext,
      request: {
        channel: 'sms';
        to: string;
        template: string;
        vars: Record<string, string>;
        locale: 'en' | 'bn';
        entity: string;
        recordId: string;
      },
    ): Promise<string>;
  };
}

export class PortalAccessService {
  constructor(private readonly deps: PortalAccessDeps) {}

  private async user(repo: RepoContext, memberId: string) {
    const userId = await this.deps.groupHousing.portalUserOf(repo, memberId);
    if (!userId) return null;
    const [u] = await repo.tx
      .select({
        id: users.id,
        username: users.username,
        status: users.status,
        lastLoginAt: users.lastLoginAt,
      })
      .from(users)
      .where(and(eq(users.id, userId), isNull(users.deletedAt)));
    return u ?? null;
  }

  async status(repo: RepoContext, memberId: string): Promise<PortalAccess> {
    await this.deps.groupHousing.member(repo, memberId);
    const u = await this.user(repo, memberId);
    const open = u ? await this.deps.invitations.openOf(repo.tx, u.id) : null;
    return PortalAccessSchema.parse({
      user: u
        ? {
            username: u.username,
            status: u.status,
            lastLoginAt: u.lastLoginAt?.toISOString() ?? null,
          }
        : null,
      invitationExpiresAt: open?.toISOString() ?? null,
    });
  }

  /** The "Member portal" role of the tenant (created once; system role, not editable). */
  private async portalRole(repo: RepoContext) {
    const [r] = await repo.tx
      .select({ id: roles.id })
      .from(roles)
      .where(and(eq(roles.key, PORTAL_ROLE), isNull(roles.deletedAt)));
    if (r) return r.id;
    const id = newId();
    const now = new Date();
    await repo.tx.insert(roles).values({
      id,
      tenantId: repo.tenantId,
      createdAt: now,
      createdBy: repo.userId,
      updatedAt: now,
      updatedBy: repo.userId,
      key: PORTAL_ROLE,
      name: { en: 'Member portal', bn: 'সদস্য পোর্টাল' },
      description: 'Group-housing members: their own records only (scope self).',
      isSystem: true,
    });
    await repo.tx.insert(rolePermissions).values(
      PORTAL_PERMISSIONS.map((permissionKey) => ({
        tenantId: repo.tenantId,
        createdBy: repo.userId,
        roleId: id,
        permissionKey,
        scope: 'self' as const,
      })),
    );
    return id;
  }

  /** A free username from the member number (`mem-00042`, suffixed when taken). */
  private async username(repo: RepoContext, memberNo: string) {
    const base = memberNo
      .toLowerCase()
      .replace(/[^a-z0-9._-]/g, '-')
      .padEnd(3, '0')
      .slice(0, 56);
    for (let i = 0; i < 5; i++) {
      const name = i === 0 ? base : `${base}-${randomBytes(2).toString('hex')}`;
      const [taken] = await repo.tx
        .select({ id: users.id })
        .from(users)
        .where(and(sql`lower(${users.username}) = ${name}`, isNull(users.deletedAt)));
      if (!taken) return name;
    }
    throw new AppError('DUPLICATE', 'No free username for this member');
  }

  /** Invites (or re-invites) the member; returns the link to share. */
  async invite(repo: RepoContext, memberId: string, origin: string) {
    const gh = this.deps.groupHousing;
    const member = await gh.member(repo, memberId);
    const contact = (
      await repo.tx.execute<{ email: string | null; phone: string | null; locale: string | null }>(
        sql`select email, phone from parties where id = ${member.partyId}`,
      )
    ).rows[0];
    let u = await this.user(repo, memberId);
    const now = new Date();
    if (!u) {
      const email = contact?.email?.trim().toLowerCase() || null;
      const [emailTaken] = email
        ? await repo.tx
            .select({ id: users.id })
            .from(users)
            .where(and(sql`lower(${users.email}) = ${email}`, isNull(users.deletedAt)))
        : [];
      const id = newId();
      const username = await this.username(repo, member.memberNo);
      await repo.tx.insert(users).values({
        id,
        tenantId: repo.tenantId,
        createdAt: now,
        createdBy: repo.userId,
        updatedAt: now,
        updatedBy: repo.userId,
        username,
        email: emailTaken ? null : email,
        phone: contact?.phone ?? member.phone ?? null,
        fullName: member.name,
        // Unusable until the member sets their own from the invitation.
        passwordHash: await hashPassword(randomBytes(32).toString('base64url')),
        kind: 'member',
        partyId: member.partyId,
      });
      await repo.tx.insert(userCompanyAccess).values({
        tenantId: repo.tenantId,
        createdBy: repo.userId,
        userId: id,
        companyId: repo.companyId!,
        isDefault: true,
      });
      await repo.tx.insert(userRoles).values({
        tenantId: repo.tenantId,
        createdBy: repo.userId,
        userId: id,
        roleId: await this.portalRole(repo),
        companyId: null,
      });
      await gh.linkPortalUser(repo, memberId, id);
      u = { id, username, status: 'active', lastLoginAt: null };
    } else if (u.status !== 'active') {
      await repo.tx
        .update(users)
        .set({
          status: 'active',
          updatedAt: now,
          updatedBy: repo.userId,
          version: sql`${users.version} + 1`,
        })
        .where(eq(users.id, u.id));
    }
    const issued = await this.deps.invitations.issue(repo.tx, {
      tenantId: repo.tenantId,
      userId: u.id,
      createdBy: repo.userId,
    });
    const link = `${origin.replace(/\/$/, '')}/portal/invite?token=${encodeURIComponent(issued.token)}`;
    const to = contact?.phone ?? member.phone ?? null;
    let sentTo: string | null = null;
    if (this.deps.messages && to) {
      await this.deps.messages.queue(repo, {
        channel: 'sms',
        to,
        template: INVITATION_TEMPLATE,
        vars: {
          memberName: member.name,
          username: u.username,
          link,
          days: String(INVITATION_DAYS),
        },
        locale: 'bn',
        entity: 'group_housing.member',
        recordId: memberId,
      });
      sentTo = to;
    }
    await gh.audit(repo, 'update', 'group_housing.member', memberId, { portalInvited: u.username });
    return PortalInviteResponseSchema.parse({
      access: await this.status(repo, memberId),
      link,
      expiresAt: issued.expiresAt.toISOString(),
      sentTo,
    });
  }

  /** Turns portal access off: sign-in refused, open sessions and invitations end. */
  async disable(repo: RepoContext, memberId: string) {
    const u = await this.user(repo, memberId);
    if (!u) throw new AppError('NOT_FOUND', 'The member has no portal account');
    const now = new Date();
    await repo.tx
      .update(users)
      .set({
        status: 'inactive',
        updatedAt: now,
        updatedBy: repo.userId,
        version: sql`${users.version} + 1`,
      })
      .where(and(eq(users.id, u.id), eq(users.kind, 'member'), ne(users.status, 'inactive')));
    await repo.tx
      .update(sessions)
      .set({ revokedAt: now, revokedReason: 'user_disabled' })
      .where(and(eq(sessions.userId, u.id), isNull(sessions.revokedAt)));
    await this.deps.groupHousing.audit(repo, 'update', 'group_housing.member', memberId, {
      portalDisabled: u.username,
    });
    return this.status(repo, memberId);
  }
}

const Id = z.object({ id: z.uuid() });

/** The office routes (`gh.member.update`; reading the status `gh.member.read`). */
export function portalAccessRoutes(service: PortalAccessService, db: Database): Router {
  const r = Router();
  const tx = <T>(req: Request, fn: (repo: RepoContext) => Promise<T>) =>
    inTransaction(req, db, {}, fn);
  const id = (req: Request) => Id.parse(req.params).id;
  r.get(
    '/group-housing/members/:id/portal',
    requirePermission('gh.member.read'),
    async (req, res) => {
      res.json(await tx(req, (repo) => service.status(repo, id(req))));
    },
  );
  r.post(
    '/group-housing/members/:id/portal/invite',
    requirePermission('gh.member.update'),
    async (req, res) => {
      const origin = req.get('origin') ?? `${req.protocol}://${req.get('host') ?? 'localhost'}`;
      res.json(await tx(req, (repo) => service.invite(repo, id(req), origin)));
    },
  );
  r.post(
    '/group-housing/members/:id/portal/disable',
    requirePermission('gh.member.update'),
    async (req, res) => {
      res.json(await tx(req, (repo) => service.disable(repo, id(req))));
    },
  );
  return r;
}
