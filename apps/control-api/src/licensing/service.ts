// Licenses (docs/05 §3–4, P3-04). Vendor side: issue from a subscription (signed JWS with the
// license key; an activation key shown once), renew (supersedes, keeps the install binding),
// revoke, allow a re-activation. Agent side: activation binds the install (installId, fingerprint,
// agent public key) into a re-signed license; heartbeats are signed by the agent key, checked for
// replay and clock skew, and answered with a signed status (`ok | renewed | revoked | reactivate`)
// and the trusted server time. The same license heartbeating from another fingerprint raises a
// `duplicate_fingerprint` alert.
import { createHash, randomBytes, randomInt } from 'node:crypto';

import { AppError } from '@nexus/contracts';
import type { Alert, IssueLicenseRequestSchema, LicenseRecord } from '@nexus/control-contracts';
import { validateSelection } from '@nexus/core-metadata';
import {
  type ActivateRequest,
  canonicalJson,
  HEARTBEAT_JWS_TYPE,
  type HeartbeatAnswer,
  type HeartbeatRequest,
  LICENSE_JWS_TYPE,
  type LicensePayload,
  verifyDetached,
} from '@nexus/licensing';
import { and, desc, eq, gt, isNull, ne, sql } from 'drizzle-orm';
import type { z } from 'zod';

import { type Actor, audit, notFound } from '../audit.js';
import type { CatalogService } from '../catalog/service.js';
import type { ClientService } from '../clients/service.js';
import type { ControlDb, ControlTx } from '../db/client.js';
import {
  clients,
  heartbeats,
  instances,
  instanceUpdates,
  licenseActivations,
  licenseAlerts,
  licenses,
} from '../db/schema.js';
import type { Signer } from '../signing/keyring.js';

type LicenseRow = typeof licenses.$inferSelect;
type IssueInput = z.output<typeof IssueLicenseRequestSchema>;

/** Accepted clock difference between agent and server (05 §4 replay/rollback guard). */
export const HEARTBEAT_SKEW_MINUTES = 15;
/** A second fingerprint seen within this window of the bound one = duplicate use. */
const DUPLICATE_WINDOW_HOURS = 72;
const KEY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

export function newActivationKey(): string {
  const group = () =>
    Array.from({ length: 5 }, () => KEY_ALPHABET[randomInt(KEY_ALPHABET.length)]).join('');
  return `NX-${group()}-${group()}-${group()}-${group()}-${group()}`;
}

export function licenseView(row: LicenseRow): LicenseRecord {
  const p = row.payload as unknown as LicensePayload;
  return {
    id: row.id,
    lid: row.lid,
    instanceId: row.instanceId,
    subscriptionId: row.subscriptionId,
    kid: row.kid,
    status: row.status as LicenseRecord['status'],
    edition: p.edition,
    modules: p.modules,
    features: p.features,
    issuedAt: row.issuedAt.toISOString(),
    expiresAt: row.expiresAt.toISOString(),
    activatedAt: row.activatedAt?.toISOString() ?? null,
    installId: row.installId,
    fingerprint: row.fingerprint,
    revokedAt: row.revokedAt?.toISOString() ?? null,
    revokeReason: row.revokeReason,
    supersededBy: row.supersededBy,
    token: row.token,
  };
}

export class LicenseService {
  constructor(
    private readonly db: ControlDb,
    private readonly signer: Signer,
    private readonly clients: ClientService,
    private readonly catalog: CatalogService,
    private readonly now: () => Date = () => new Date(),
  ) {}

  private async sign(payload: LicensePayload) {
    return this.signer.sign('license', LICENSE_JWS_TYPE, payload);
  }

  private async alert(
    tx: ControlTx,
    kind: Alert['kind'],
    instanceId: string | null,
    licenseId: string | null,
    details: Record<string, unknown>,
  ) {
    // Rule-type alerts (over_user_limit, integrity_failed) stay one open alert per instance
    // (partial unique index).
    await tx
      .insert(licenseAlerts)
      .values({
        kind,
        instanceId,
        licenseId,
        details,
        severity: kind === 'over_user_limit' ? 'warning' : 'critical',
        createdAt: this.now(),
      })
      .onConflictDoNothing();
  }

  // --------------------------------------------------------------- vendor side

  async list(instanceId: string): Promise<LicenseRecord[]> {
    await this.clients.instanceRow(this.db, instanceId);
    const rows = await this.db
      .select()
      .from(licenses)
      .where(eq(licenses.instanceId, instanceId))
      .orderBy(desc(licenses.issuedAt));
    return rows.map(licenseView);
  }

  private async row(tx: ControlTx | ControlDb, id: string): Promise<LicenseRow> {
    const [row] = await tx.select().from(licenses).where(eq(licenses.id, id));
    if (!row) throw notFound('License');
    return row;
  }

  async get(id: string): Promise<LicenseRecord> {
    return licenseView(await this.row(this.db, id));
  }

  /**
   * Issues a license for an instance from one of its client's subscriptions. The payload lists
   * every enabled module and feature explicitly (05 §3.1); the instance's install binding, if any,
   * carries over (renewal needs no re-activation). Older live licenses become `superseded`.
   */
  async issue(
    instanceId: string,
    input: IssueInput,
    actor: Actor,
    renewalOf?: LicenseRow,
  ): Promise<{ license: LicenseRecord; activationKey: string }> {
    return this.db.transaction(async (tx) => {
      const instance = await this.clients.instanceRow(tx, instanceId);
      if (instance.status === 'retired')
        throw new AppError('BUSINESS_RULE', 'This instance is retired', {
          rule: 'instance_retired',
        });
      const sub = await this.catalog.row(tx, input.subscriptionId);
      if (sub.clientId !== instance.clientId)
        throw new AppError('VALIDATION_FAILED', 'The subscription belongs to another client', {
          details: [
            {
              path: 'subscriptionId',
              code: 'other_client',
              message: 'Not this client’s subscription',
            },
          ],
        });
      if (sub.status !== 'active')
        throw new AppError('BUSINESS_RULE', 'Activate the subscription before issuing a license', {
          rule: 'subscription_not_active',
        });
      const selection = sub.selection;
      const problems = validateSelection(this.catalog.manifests, selection).filter(
        (i) => i.level === 'error',
      );
      if (problems.length)
        throw new AppError(
          'BUSINESS_RULE',
          'The subscription’s feature selection no longer fits this release',
          {
            rule: 'selection_invalid',
            details: problems.map((p) => ({ path: 'selection', code: p.code, message: p.message })),
          },
        );
      const [client] = await tx.select().from(clients).where(eq(clients.id, instance.clientId));

      const now = this.now();
      const expiresOn = input.expiresOn ?? sub.endsOn;
      // The license covers the whole last day (Asia/Dhaka, UTC+6): it ends at the next local midnight.
      const expiresAt = new Date(`${expiresOn}T18:00:00.000Z`);
      if (expiresAt <= now)
        throw new AppError('VALIDATION_FAILED', 'The expiry date has passed', {
          details: [{ path: 'expiresOn', code: 'past', message: 'Choose a future date' }],
        });
      const lid = `lic_${randomBytes(16).toString('hex')}`;
      const bound = renewalOf?.fingerprint
        ? renewalOf
        : instance.fingerprintHash
          ? {
              installId: instance.installId,
              fingerprint: instance.fingerprintHash,
              agentPublicKey: instance.agentPublicKey,
            }
          : null;
      const payload: LicensePayload = {
        lid,
        kid: this.signer.activeKid('license'),
        clientId: instance.clientId,
        clientName: client!.legalName ?? client!.name,
        instanceId,
        installId: bound?.installId ?? null,
        fingerprint: bound?.fingerprint ?? null,
        agentPublicKey: bound?.agentPublicKey ?? null,
        edition: sub.plan,
        modules: [...selection.modules].sort(),
        features: [...selection.features].sort(),
        disabledItems: [...(selection.disabledItems ?? [])].sort(),
        disabledFeatureData: selection.disabledFeatureData ?? {},
        limits: {
          namedUsers: sub.maxUsers,
          companies: sub.maxCompanies,
          branches: sub.maxBranches,
        },
        issuedAt: now.toISOString(),
        notBefore: now.toISOString(),
        expiresAt: expiresAt.toISOString(),
        heartbeat: { intervalHours: input.heartbeatIntervalHours },
        grace: { expiryDays: input.graceExpiryDays, heartbeatDays: input.graceHeartbeatDays },
        channel: instance.channel as LicensePayload['channel'],
        watermark: `wm_${sha256(`${lid}:${instance.clientId}`).slice(0, 16)}`,
      };
      const { token, kid } = await this.sign(payload);
      const activationKey = newActivationKey();
      const [row] = await tx
        .insert(licenses)
        .values({
          lid,
          instanceId,
          subscriptionId: sub.id,
          kid,
          status: bound ? 'active' : 'issued',
          payload: payload,
          token,
          activationKeyHash: sha256(activationKey),
          issuedAt: now,
          expiresAt,
          activatedAt: bound ? now : null,
          installId: bound?.installId ?? null,
          fingerprint: bound?.fingerprint ?? null,
          agentPublicKey: bound?.agentPublicKey ?? null,
          createdBy: actor.userId,
        })
        .returning();
      await tx
        .update(licenses)
        .set({ status: 'superseded', supersededBy: row!.id })
        .where(
          and(
            eq(licenses.instanceId, instanceId),
            ne(licenses.id, row!.id),
            sql`${licenses.status} in ('issued','active')`,
          ),
        );
      await audit(
        tx,
        actor,
        {
          action: renewalOf ? 'license_renewed' : 'license_issued',
          entity: 'license',
          entityId: row!.id,
          after: {
            lid,
            instanceId,
            subscriptionId: sub.id,
            modules: payload.modules,
            features: payload.features,
            expiresAt: payload.expiresAt,
            kid,
          },
        },
        now,
      );
      return { license: licenseView(row!), activationKey };
    });
  }

  async renew(id: string, input: { expiresOn?: string | undefined }, actor: Actor) {
    const current = await this.row(this.db, id);
    if (current.status === 'revoked')
      throw new AppError('INVALID_STATE', 'A revoked license can’t be renewed — issue a new one');
    const p = current.payload as unknown as LicensePayload;
    return this.issue(
      current.instanceId,
      {
        subscriptionId: current.subscriptionId,
        ...(input.expiresOn ? { expiresOn: input.expiresOn } : {}),
        heartbeatIntervalHours: p.heartbeat.intervalHours,
        graceExpiryDays: p.grace.expiryDays,
        graceHeartbeatDays: p.grace.heartbeatDays,
      },
      actor,
      current,
    );
  }

  async revoke(id: string, reason: string, actor: Actor): Promise<LicenseRecord> {
    return this.db.transaction(async (tx) => {
      const current = await this.row(tx, id);
      if (current.status === 'revoked') throw new AppError('INVALID_STATE', 'Already revoked');
      const [row] = await tx
        .update(licenses)
        .set({ status: 'revoked', revokedAt: this.now(), revokeReason: reason })
        .where(eq(licenses.id, id))
        .returning();
      await audit(
        tx,
        actor,
        {
          action: 'license_revoked',
          entity: 'license',
          entityId: id,
          before: { status: current.status },
          after: { status: 'revoked', reason },
        },
        this.now(),
      );
      return licenseView(row!);
    });
  }

  /** The vendor approves one re-activation from a new fingerprint (VPS moved, 05 §3.2). */
  async allowReactivation(id: string, actor: Actor): Promise<LicenseRecord> {
    return this.db.transaction(async (tx) => {
      const current = await this.row(tx, id);
      if (current.status !== 'active' && current.status !== 'issued')
        throw new AppError('INVALID_STATE', 'Only a live license can be re-activated');
      const [row] = await tx
        .update(licenses)
        .set({ reactivationAllowed: true })
        .where(eq(licenses.id, id))
        .returning();
      await audit(
        tx,
        actor,
        {
          action: 'license_reactivation_allowed',
          entity: 'license',
          entityId: id,
          after: { fingerprint: current.fingerprint },
        },
        this.now(),
      );
      return licenseView(row!);
    });
  }

  async activity(instanceId: string) {
    await this.clients.instanceRow(this.db, instanceId);
    const [acts, beats, alerts, updates] = await Promise.all([
      this.db
        .select({ a: licenseActivations })
        .from(licenseActivations)
        .innerJoin(licenses, eq(licenses.id, licenseActivations.licenseId))
        .where(eq(licenses.instanceId, instanceId))
        .orderBy(desc(licenseActivations.at), desc(licenseActivations.id))
        .limit(50),
      this.db
        .select()
        .from(heartbeats)
        .where(eq(heartbeats.instanceId, instanceId))
        .orderBy(desc(heartbeats.at), desc(heartbeats.id))
        .limit(50),
      this.db
        .select()
        .from(licenseAlerts)
        .where(eq(licenseAlerts.instanceId, instanceId))
        .orderBy(desc(licenseAlerts.createdAt))
        .limit(50),
      this.db
        .select()
        .from(instanceUpdates)
        .where(eq(instanceUpdates.instanceId, instanceId))
        .orderBy(desc(instanceUpdates.at), desc(instanceUpdates.id))
        .limit(50),
    ]);
    return {
      activations: acts.map(({ a }) => ({
        id: a.id,
        licenseId: a.licenseId!,
        fingerprint: a.fingerprint,
        installId: a.installId,
        domain: a.domain,
        ip: a.ip,
        result: a.result as 'activated',
        at: a.at.toISOString(),
      })),
      heartbeats: beats.map((h) => ({
        id: h.id,
        at: h.at.toISOString(),
        version: h.version,
        packageVersion: h.packageVersion,
        activeUsers: h.activeUsers,
        namedUsers: h.namedUsers,
        companies: h.companies,
        ip: h.ip,
        status: h.status,
        signatureOk: h.signatureOk,
      })),
      alerts: alerts.map(alertView),
      updates: updates.map((u) => ({
        id: u.id,
        fromVersion: u.fromVersion,
        toVersion: u.toVersion,
        status: u.status as 'applied',
        error: u.error,
        backupId: u.backupId,
        at: u.at.toISOString(),
      })),
    };
  }

  async openAlerts(): Promise<Alert[]> {
    const rows = await this.db
      .select()
      .from(licenseAlerts)
      .where(isNull(licenseAlerts.resolvedAt))
      .orderBy(desc(licenseAlerts.createdAt))
      .limit(200);
    return rows.map(alertView);
  }

  async resolveAlert(id: string, actor: Actor): Promise<Alert> {
    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .update(licenseAlerts)
        .set({ resolvedAt: this.now(), resolvedBy: actor.userId })
        .where(and(eq(licenseAlerts.id, id), isNull(licenseAlerts.resolvedAt)))
        .returning();
      if (!row) throw notFound('Open alert');
      await audit(
        tx,
        actor,
        {
          action: 'license_alert_resolved',
          entity: 'license_alert',
          entityId: id,
          after: { kind: row.kind },
        },
        this.now(),
      );
      return alertView(row);
    });
  }

  // ---------------------------------------------------------------- agent side

  /** The bound agent key of a live, activated license of this instance (agent request auth). */
  async agentKeyFor(instanceId: string, lid: string): Promise<string | null> {
    return (await this.agentLicense(instanceId, lid))?.key ?? null;
  }

  /** The bound license (id + agent key) behind an agent request, or null. */
  async agentLicense(instanceId: string, lid: string): Promise<{ id: string; key: string } | null> {
    if (!lid) return null;
    const [row] = await this.db
      .select({
        id: licenses.id,
        key: licenses.agentPublicKey,
        status: licenses.status,
        instanceId: licenses.instanceId,
      })
      .from(licenses)
      .where(eq(licenses.lid, lid));
    if (!row?.key || row.instanceId !== instanceId || row.status === 'revoked') return null;
    return { id: row.id, key: row.key };
  }

  /** The service's clock (agent request freshness). */
  clock(): Date {
    return this.now();
  }

  /**
   * Activation (05 §4): the key finds a live license; a first activation (or one the vendor
   * allowed) binds installId, fingerprint and the agent key into a re-signed license. Another
   * fingerprint without approval is refused (409) and alerted.
   */
  async activate(
    input: ActivateRequest,
    ip: string | null,
  ): Promise<{ license: string; serverTime: string }> {
    type Outcome =
      { kind: 'ok'; token: string } | { kind: 'key' } | { kind: 'revoked' } | { kind: 'mismatch' };
    const outcome = await this.db.transaction<Outcome>(async (tx) => {
      const now = this.now();
      const [row] = await tx
        .select()
        .from(licenses)
        .where(eq(licenses.activationKeyHash, sha256(input.licenseKey)))
        .for('update');
      const record = (licenseId: string | null, result: string) =>
        tx.insert(licenseActivations).values({
          licenseId,
          fingerprint: input.fingerprint,
          installId: input.installId,
          domain: input.domain,
          ip,
          result,
          at: now,
        });
      if (!row) {
        await record(null, 'refused_key');
        return { kind: 'key' };
      }
      if (row.status === 'revoked' || row.status === 'superseded' || row.expiresAt <= now) {
        await record(row.id, 'refused_revoked');
        return { kind: 'revoked' };
      }
      const sameInstall =
        row.fingerprint === input.fingerprint && row.installId === input.installId;
      if (row.fingerprint && !sameInstall && !row.reactivationAllowed) {
        await record(row.id, 'refused_mismatch');
        await this.alert(tx, 'fingerprint_mismatch', row.instanceId, row.id, {
          bound: row.fingerprint,
          offered: input.fingerprint,
          domain: input.domain,
          ip,
        });
        return { kind: 'mismatch' };
      }
      const old = row.payload as unknown as LicensePayload;
      const payload: LicensePayload = {
        ...old,
        installId: input.installId,
        fingerprint: input.fingerprint,
        agentPublicKey: input.agentPublicKey,
        kid: this.signer.activeKid('license'),
      };
      const { token, kid } = await this.sign(payload);
      await tx
        .update(licenses)
        .set({
          status: 'active',
          payload: payload,
          token,
          kid,
          activatedAt: row.activatedAt ?? now,
          installId: input.installId,
          fingerprint: input.fingerprint,
          agentPublicKey: input.agentPublicKey,
          reactivationAllowed: false,
        })
        .where(eq(licenses.id, row.id));
      await tx
        .update(instances)
        .set({
          installId: input.installId,
          fingerprintHash: input.fingerprint,
          agentPublicKey: input.agentPublicKey,
          status: 'active',
          domain: sql`coalesce(${instances.domain}, ${input.domain})`,
          updatedAt: now,
        })
        .where(eq(instances.id, row.instanceId));
      await record(row.id, row.fingerprint && !sameInstall ? 'reactivated' : 'activated');
      await audit(
        tx,
        { userId: null, meta: { ip, userAgent: 'agent', requestId: 'activation' } },
        {
          action: 'license_activated',
          entity: 'license',
          entityId: row.id,
          after: {
            installId: input.installId,
            fingerprint: input.fingerprint,
            domain: input.domain,
          },
        },
        now,
      );
      return { kind: 'ok', token };
    });
    if (outcome.kind === 'key') throw new AppError('NOT_FOUND', 'Unknown license key');
    if (outcome.kind === 'revoked')
      throw new AppError('FORBIDDEN', 'This license is no longer valid');
    if (outcome.kind === 'mismatch')
      throw new AppError(
        'INVALID_STATE',
        'This license is bound to another server. Ask the vendor to approve a re-activation.',
      );
    return { license: outcome.token, serverTime: this.now().toISOString() };
  }

  /**
   * Heartbeat (05 §4). Signed by the agent key bound at activation; `ts` within ±15 min; nonce
   * single-use. Answer (signed): revoked / reactivate (another fingerprint) / renewed (a newer
   * license exists, included) / ok — always with `serverTime` and the request's nonce.
   */
  async heartbeat(
    body: HeartbeatRequest,
    signature: string,
    ip: string | null,
  ): Promise<{ answer: string }> {
    type Outcome =
      | { kind: 'answer'; answer: HeartbeatAnswer }
      | { kind: 'unknown' }
      | { kind: 'bad_signature' }
      | { kind: 'skew' }
      | { kind: 'replay' };
    const outcome = await this.db.transaction<Outcome>(async (tx) => {
      const now = this.now();
      const [lic] = await tx.select().from(licenses).where(eq(licenses.lid, body.lid));
      if (!lic?.agentPublicKey) return { kind: 'unknown' };
      if (!verifyDetached(canonicalJson(body), signature, lic.agentPublicKey)) {
        await this.alert(tx, 'bad_signature', lic.instanceId, lic.id, { ip });
        return { kind: 'bad_signature' };
      }
      if (Math.abs(new Date(body.ts).getTime() - now.getTime()) > HEARTBEAT_SKEW_MINUTES * 60_000)
        return { kind: 'skew' };
      const [seen] = await tx
        .select({ id: heartbeats.id })
        .from(heartbeats)
        .where(and(eq(heartbeats.licenseId, lic.id), eq(heartbeats.nonce, body.nonce)));
      if (seen) {
        await this.alert(tx, 'replay', lic.instanceId, lic.id, { nonce: body.nonce, ip });
        return { kind: 'replay' };
      }

      let answer: HeartbeatAnswer = {
        status: 'ok',
        lid: lic.lid,
        nonce: body.nonce,
        serverTime: now.toISOString(),
      };
      const otherInstall = body.fingerprint !== lic.fingerprint || body.installId !== lic.installId;
      if (lic.status === 'revoked') {
        answer = { ...answer, status: 'revoked', reason: lic.revokeReason ?? 'revoked' };
        await this.alert(tx, 'revoked_license_used', lic.instanceId, lic.id, {
          ip,
          fingerprint: body.fingerprint,
        });
      } else if (otherInstall) {
        // Same license from a second machine: if the bound one is alive too, it's a copy.
        const since = new Date(now.getTime() - DUPLICATE_WINDOW_HOURS * 3_600_000);
        const [boundAlive] = await tx
          .select({ id: heartbeats.id })
          .from(heartbeats)
          .where(
            and(
              eq(heartbeats.licenseId, lic.id),
              eq(heartbeats.fingerprint, lic.fingerprint ?? ''),
              gt(heartbeats.at, since),
            ),
          )
          .limit(1);
        await this.alert(
          tx,
          boundAlive ? 'duplicate_fingerprint' : 'fingerprint_mismatch',
          lic.instanceId,
          lic.id,
          { bound: lic.fingerprint, seen: body.fingerprint, installId: body.installId, ip },
        );
        answer = {
          ...answer,
          status: 'reactivate',
          reason: 'This license is bound to another server',
        };
      } else if (lic.status === 'superseded') {
        const [newer] = await tx
          .select()
          .from(licenses)
          .where(
            and(
              eq(licenses.instanceId, lic.instanceId),
              sql`${licenses.status} in ('issued','active')`,
            ),
          )
          .orderBy(desc(licenses.issuedAt))
          .limit(1);
        if (newer?.status === 'active' && newer.fingerprint === lic.fingerprint)
          answer = { ...answer, status: 'renewed', newLicense: newer.token };
        else if (newer)
          answer = { ...answer, status: 'reactivate', reason: 'A new license needs activation' };
        else answer = { ...answer, status: 'revoked', reason: 'superseded' };
      }
      const limits = (lic.payload as unknown as LicensePayload).limits;
      if (body.namedUsers > limits.namedUsers) {
        await this.alert(tx, 'over_user_limit', lic.instanceId, lic.id, {
          namedUsers: body.namedUsers,
          limit: limits.namedUsers,
        });
      }
      // Integrity self-check (05 §6, P9-02): open while the runtime reports a failure, resolved by
      // the first heartbeat that reports it clean again.
      if (body.integrity?.status === 'failed') {
        await this.alert(tx, 'integrity_failed', lic.instanceId, lic.id, {
          failedSince: body.integrity.failedSince,
          problems: body.integrity.problems,
        });
      } else if (body.integrity?.status === 'ok') {
        await tx
          .update(licenseAlerts)
          .set({ resolvedAt: now })
          .where(
            and(
              eq(licenseAlerts.instanceId, lic.instanceId),
              eq(licenseAlerts.kind, 'integrity_failed'),
              isNull(licenseAlerts.resolvedAt),
            ),
          );
      }
      await tx.insert(heartbeats).values({
        instanceId: lic.instanceId,
        licenseId: lic.id,
        at: now,
        version: body.version,
        packageVersion: body.packageVersion,
        activeUsers: body.activeUsers,
        namedUsers: body.namedUsers,
        companies: body.companies,
        dbSizeMb: body.dbSizeMb ?? null,
        diskFreeMb: body.diskFreeMb ?? null,
        diskTotalMb: body.diskTotalMb ?? null,
        errors24h: body.errors24h ?? null,
        backupOk: body.lastBackup?.ok ?? null,
        backupAt: body.lastBackup ? new Date(body.lastBackup.at) : null,
        fingerprint: body.fingerprint,
        installId: body.installId,
        ip,
        signatureOk: true,
        status: answer.status,
        nonce: body.nonce,
      });
      if (!otherInstall) {
        await tx
          .update(instances)
          .set({
            lastHeartbeatAt: now,
            runtimeVersion: body.version,
            packageVersion: body.packageVersion,
          })
          .where(eq(instances.id, lic.instanceId));
      }
      return { kind: 'answer', answer };
    });
    if (outcome.kind === 'unknown')
      throw new AppError('NOT_FOUND', 'Unknown or not activated license');
    if (outcome.kind === 'bad_signature')
      throw new AppError('UNAUTHENTICATED', 'The heartbeat signature is not valid');
    if (outcome.kind === 'skew')
      throw new AppError('BAD_REQUEST', 'The server clock differs too much — check the time');
    if (outcome.kind === 'replay')
      throw new AppError('DUPLICATE', 'This heartbeat was already received');
    const { token } = await this.signer.sign('license', HEARTBEAT_JWS_TYPE, outcome.answer);
    return { answer: token };
  }
}

export function alertView(row: typeof licenseAlerts.$inferSelect): Alert {
  return {
    id: row.id,
    instanceId: row.instanceId,
    licenseId: row.licenseId,
    kind: row.kind as Alert['kind'],
    severity: row.severity as Alert['severity'],
    details: row.details,
    createdAt: row.createdAt.toISOString(),
    resolvedAt: row.resolvedAt?.toISOString() ?? null,
  };
}
