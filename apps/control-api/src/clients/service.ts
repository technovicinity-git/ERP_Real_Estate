// Clients and their instances (docs/04 §1–2, P3-02). Soft delete, optimistic locking, audit.
import { AppError, type ErrorDetail } from '@nexus/contracts';
import type {
  Client,
  ClientInput,
  ClientUpdateSchema,
  Instance,
  InstanceInput,
  InstanceUpdateSchema,
} from '@nexus/control-contracts';
import type { z } from 'zod';

type ClientPatch = Omit<z.output<typeof ClientUpdateSchema>, 'version'>;
type InstancePatch = Omit<z.output<typeof InstanceUpdateSchema>, 'version'>;
import { and, asc, count, eq, ilike, isNull, or, type SQL, sql } from 'drizzle-orm';

import { type Actor, audit, diff, duplicateOn, notFound, stale } from '../audit.js';
import type { ControlDb, ControlTx } from '../db/client.js';
import { clients, instances, licenses } from '../db/schema.js';

type ClientRow = typeof clients.$inferSelect;
type InstanceRow = typeof instances.$inferSelect;

export function clientView(row: ClientRow, instanceCount = 0): Client {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    legalName: row.legalName,
    country: row.country,
    bin: row.bin,
    tin: row.tin,
    tradeLicense: row.tradeLicense,
    address: row.address,
    contacts: row.contacts.map((c) => ({
      name: c.name,
      ...(c.role ? { role: c.role } : {}),
      ...(c.email ? { email: c.email } : {}),
      ...(c.phone ? { phone: c.phone } : {}),
    })),
    salesOwner: row.salesOwner,
    notes: row.notes,
    contractStart: row.contractStart,
    contractEnd: row.contractEnd,
    status: row.status as Client['status'],
    instanceCount,
    version: row.version,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function instanceView(row: InstanceRow): Instance {
  return {
    id: row.id,
    clientId: row.clientId,
    name: row.name,
    kind: row.kind as Instance['kind'],
    env: row.env as Instance['env'],
    domain: row.domain,
    runtimeVersion: row.runtimeVersion,
    packageVersion: row.packageVersion,
    channel: row.channel as Instance['channel'],
    status: row.status as Instance['status'],
    installId: row.installId,
    fingerprintHash: row.fingerprintHash,
    lastHeartbeatAt: row.lastHeartbeatAt?.toISOString() ?? null,
    version: row.version,
    createdAt: row.createdAt.toISOString(),
  };
}

type ClientValues = Partial<Omit<typeof clients.$inferInsert, 'id' | 'version'>>;

function clientValues(input: ClientPatch & Record<string, unknown>): ClientValues {
  const out: ClientValues = {};
  const keys = [
    'code',
    'name',
    'legalName',
    'country',
    'bin',
    'tin',
    'tradeLicense',
    'address',
    'salesOwner',
    'notes',
    'contractStart',
    'contractEnd',
    'status',
  ] as const;
  for (const k of keys) if (input[k] !== undefined) (out as Record<string, unknown>)[k] = input[k];
  if (input.contacts !== undefined)
    out.contacts = input.contacts.map((c) => ({
      name: c.name,
      ...(c.role ? { role: c.role } : {}),
      ...(c.email ? { email: c.email } : {}),
      ...(c.phone ? { phone: c.phone } : {}),
    }));
  return out;
}

function contractCheck(start: string | null | undefined, end: string | null | undefined) {
  if (start && end && end < start) {
    const d: ErrorDetail = {
      path: 'contractEnd',
      code: 'before_start',
      message: 'The contract end must be after its start',
    };
    throw new AppError('VALIDATION_FAILED', d.message, { details: [d] });
  }
}

export class ClientService {
  constructor(
    private readonly db: ControlDb,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async list(query: {
    page: number;
    pageSize: number;
    q?: string | undefined;
    status?: string | undefined;
  }) {
    const where: SQL[] = [isNull(clients.deletedAt)];
    if (query.q) {
      const like = `%${query.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
      where.push(
        or(ilike(clients.name, like), ilike(clients.code, like), ilike(clients.legalName, like))!,
      );
    }
    if (query.status) where.push(eq(clients.status, query.status));
    const cond = and(...where);
    const [rows, [total]] = await Promise.all([
      this.db
        .select({
          client: clients,
          instances: sql<number>`(select count(*)::int from instances i where i.client_id = ${clients.id} and i.deleted_at is null)`,
        })
        .from(clients)
        .where(cond)
        .orderBy(asc(clients.name), asc(clients.id))
        .limit(query.pageSize)
        .offset((query.page - 1) * query.pageSize),
      this.db.select({ n: count() }).from(clients).where(cond),
    ]);
    return {
      data: rows.map((r) => clientView(r.client, r.instances)),
      meta: { page: query.page, pageSize: query.pageSize, total: total?.n ?? 0 },
    };
  }

  async row(tx: ControlTx | ControlDb, id: string): Promise<ClientRow> {
    const [row] = await tx
      .select()
      .from(clients)
      .where(and(eq(clients.id, id), isNull(clients.deletedAt)));
    if (!row) throw notFound('Client');
    return row;
  }

  async get(id: string): Promise<Client> {
    const row = await this.row(this.db, id);
    const [n] = await this.db
      .select({ n: count() })
      .from(instances)
      .where(and(eq(instances.clientId, id), isNull(instances.deletedAt)));
    return clientView(row, n?.n ?? 0);
  }

  async create(input: ClientInput, actor: Actor): Promise<Client> {
    contractCheck(input.contractStart, input.contractEnd);
    try {
      return await this.db.transaction(async (tx) => {
        const [row] = await tx
          .insert(clients)
          .values({
            ...(clientValues(input as Record<string, unknown>) as typeof clients.$inferInsert),
            createdBy: actor.userId,
            updatedBy: actor.userId,
          })
          .returning();
        await audit(
          tx,
          actor,
          {
            action: 'client_created',
            entity: 'client',
            entityId: row!.id,
            after: { code: row!.code, name: row!.name },
          },
          this.now(),
        );
        return clientView(row!);
      });
    } catch (error) {
      return duplicateOn(error, 'code', 'Another client already uses this code');
    }
  }

  async update(id: string, version: number, input: ClientPatch, actor: Actor): Promise<Client> {
    try {
      return await this.db.transaction(async (tx) => {
        const current = await this.row(tx, id);
        if (current.version !== version) throw stale(current.version);
        const values = clientValues(input);
        contractCheck(
          values.contractStart ?? current.contractStart,
          values.contractEnd ?? current.contractEnd,
        );
        const changes = diff(current, values);
        const [row] = await tx
          .update(clients)
          .set({
            ...values,
            updatedAt: this.now(),
            updatedBy: actor.userId,
            version: current.version + 1,
          })
          .where(and(eq(clients.id, id), eq(clients.version, version)))
          .returning();
        if (!row) throw stale(current.version);
        await audit(
          tx,
          actor,
          { action: 'client_updated', entity: 'client', entityId: id, ...changes },
          this.now(),
        );
        const [n] = await tx
          .select({ n: count() })
          .from(instances)
          .where(and(eq(instances.clientId, id), isNull(instances.deletedAt)));
        return clientView(row, n?.n ?? 0);
      });
    } catch (error) {
      return duplicateOn(error, 'code', 'Another client already uses this code');
    }
  }

  /** Soft delete; refused while the client has instances. */
  async remove(id: string, version: number, actor: Actor): Promise<void> {
    await this.db.transaction(async (tx) => {
      const current = await this.row(tx, id);
      if (current.version !== version) throw stale(current.version);
      const [n] = await tx
        .select({ n: count() })
        .from(instances)
        .where(and(eq(instances.clientId, id), isNull(instances.deletedAt)));
      if ((n?.n ?? 0) > 0)
        throw new AppError('BUSINESS_RULE', 'Retire and remove this client’s instances first', {
          rule: 'client_has_instances',
        });
      await tx
        .update(clients)
        .set({ deletedAt: this.now(), updatedBy: actor.userId, version: current.version + 1 })
        .where(eq(clients.id, id));
      await audit(
        tx,
        actor,
        {
          action: 'client_deleted',
          entity: 'client',
          entityId: id,
          before: { code: current.code },
        },
        this.now(),
      );
    });
  }

  // --------------------------------------------------------------- instances

  async instances(clientId: string): Promise<Instance[]> {
    await this.row(this.db, clientId);
    const rows = await this.db
      .select()
      .from(instances)
      .where(and(eq(instances.clientId, clientId), isNull(instances.deletedAt)))
      .orderBy(asc(instances.name));
    return rows.map(instanceView);
  }

  async instanceRow(tx: ControlTx | ControlDb, id: string): Promise<InstanceRow> {
    const [row] = await tx
      .select()
      .from(instances)
      .where(and(eq(instances.id, id), isNull(instances.deletedAt)));
    if (!row) throw notFound('Instance');
    return row;
  }

  async instance(id: string): Promise<{ instance: Instance; client: Client }> {
    const row = await this.instanceRow(this.db, id);
    return { instance: instanceView(row), client: await this.get(row.clientId) };
  }

  async createInstance(clientId: string, input: InstanceInput, actor: Actor): Promise<Instance> {
    return this.db.transaction(async (tx) => {
      const client = await this.row(tx, clientId);
      if (client.status === 'churned')
        throw new AppError('BUSINESS_RULE', 'This client has churned', { rule: 'client_churned' });
      const [row] = await tx
        .insert(instances)
        .values({
          clientId,
          name: input.name,
          kind: input.kind,
          env: input.env ?? 'prod',
          domain: input.domain ?? null,
          channel: input.channel ?? 'stable',
          status: input.status ?? 'pending',
          createdBy: actor.userId,
          updatedBy: actor.userId,
        })
        .returning();
      await audit(
        tx,
        actor,
        {
          action: 'instance_created',
          entity: 'instance',
          entityId: row!.id,
          after: { clientId, name: row!.name, kind: row!.kind },
        },
        this.now(),
      );
      return instanceView(row!);
    });
  }

  async updateInstance(
    id: string,
    version: number,
    input: InstancePatch,
    actor: Actor,
  ): Promise<Instance> {
    return this.db.transaction(async (tx) => {
      const current = await this.instanceRow(tx, id);
      if (current.version !== version) throw stale(current.version);
      const values: Partial<typeof instances.$inferInsert> = {};
      for (const k of ['name', 'kind', 'env', 'domain', 'channel', 'status'] as const)
        if (input[k] !== undefined) (values as Record<string, unknown>)[k] = input[k];
      if (values.status === 'retired') {
        // A retired instance keeps no usable license.
        await tx
          .update(licenses)
          .set({ status: 'revoked', revokedAt: this.now(), revokeReason: 'instance retired' })
          .where(and(eq(licenses.instanceId, id), sql`${licenses.status} in ('issued','active')`));
      }
      const changes = diff(current, values);
      const [row] = await tx
        .update(instances)
        .set({
          ...values,
          updatedAt: this.now(),
          updatedBy: actor.userId,
          version: current.version + 1,
        })
        .where(and(eq(instances.id, id), eq(instances.version, version)))
        .returning();
      if (!row) throw stale(current.version);
      await audit(
        tx,
        actor,
        { action: 'instance_updated', entity: 'instance', entityId: id, ...changes },
        this.now(),
      );
      return instanceView(row);
    });
  }
}
