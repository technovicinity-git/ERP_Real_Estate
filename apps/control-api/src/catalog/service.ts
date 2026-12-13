// Module catalog, presets and subscriptions (docs/04 §1–2, §3.3, P3-02/P3-02b). The tree comes
// from the release's manifests; the vendor sets prices and availability per module/feature. A
// subscription's selection is validated exactly as the runtime will resolve it, and its catalog
// total is computed in exact decimals.
import { AppError, type ErrorDetail, todayIn } from '@nexus/contracts';
import {
  type CatalogResponse,
  PRESET_DEFINITIONS,
  type Subscription,
  type SubscriptionInput,
} from '@nexus/control-contracts';
import {
  type FeatureNode,
  type FeatureSelection,
  featureTree,
  fullSelection,
  indexTree,
  type ModuleManifest,
  removalImpact,
  selectionFrom,
  selectionPrice,
  validateSelection,
} from '@nexus/core-metadata';
import { and, asc, desc, eq, isNull } from 'drizzle-orm';

import { type Actor, audit, diff, notFound, stale } from '../audit.js';
import type { ClientService } from '../clients/service.js';
import type { ControlDb, ControlTx } from '../db/client.js';
import { catalogPrices, subscriptions } from '../db/schema.js';
import { CATALOG_MANIFESTS } from './manifests.js';

type SubscriptionRow = typeof subscriptions.$inferSelect;

export function subscriptionView(row: SubscriptionRow): Subscription {
  return {
    id: row.id,
    clientId: row.clientId,
    plan: row.plan as Subscription['plan'],
    startsOn: row.startsOn,
    endsOn: row.endsOn,
    maxUsers: row.maxUsers,
    maxCompanies: row.maxCompanies,
    maxBranches: row.maxBranches,
    selection: {
      modules: row.selection.modules,
      features: row.selection.features,
      disabledItems: row.selection.disabledItems ?? [],
      disabledFeatureData: row.selection.disabledFeatureData ?? {},
    },
    amount: row.amount,
    catalogTotal: row.catalogTotal,
    currency: 'BDT',
    status: row.status as Subscription['status'],
    notes: row.notes,
    version: row.version,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

const normalize = (s: FeatureSelection): FeatureSelection => ({
  modules: [...new Set(s.modules)].sort(),
  features: [...new Set(s.features)].sort(),
  disabledItems: [...new Set(s.disabledItems)].sort(),
  disabledFeatureData: s.disabledFeatureData,
});

export class CatalogService {
  readonly tree: FeatureNode[];

  constructor(
    private readonly db: ControlDb,
    private readonly clients: ClientService,
    readonly manifests: readonly ModuleManifest[] = CATALOG_MANIFESTS,
    private readonly now: () => Date = () => new Date(),
  ) {
    this.tree = featureTree(manifests);
  }

  private presetSelection(keys: readonly string[] | '*'): FeatureSelection {
    if (keys === '*') return fullSelection(this.tree);
    const index = indexTree(this.tree);
    const expanded = keys.flatMap((k) =>
      k.endsWith('.*') ? [...index.keys()].filter((x) => x.startsWith(k.slice(0, -1))) : [k],
    );
    return selectionFrom(this.tree, expanded);
  }

  private async priceRows() {
    const rows = await this.db.select().from(catalogPrices);
    const prices: Record<string, string> = {};
    const inactive: string[] = [];
    for (const r of rows) {
      if (r.priceMonthly !== null) prices[r.key] = r.priceMonthly;
      if (!r.active) inactive.push(r.key);
    }
    return { prices, inactive };
  }

  async catalog(): Promise<CatalogResponse> {
    const { prices, inactive } = await this.priceRows();
    return {
      tree: this.tree,
      prices,
      inactive,
      presets: PRESET_DEFINITIONS.map((p) => ({
        key: p.key,
        kind: p.kind,
        label: p.label,
        selection: this.presetSelection(p.keys),
      })),
      currency: 'BDT',
    };
  }

  async setPrice(
    key: string,
    input: { priceMonthly: string | null; active: boolean },
    actor: Actor,
  ) {
    const node = indexTree(this.tree).get(key);
    if (!node) throw notFound('Module or feature');
    if (node.alwaysOn && !input.active)
      throw new AppError('BUSINESS_RULE', 'Always-on modules can’t be withdrawn', {
        rule: 'always_on',
      });
    await this.db.transaction(async (tx) => {
      const [before] = await tx.select().from(catalogPrices).where(eq(catalogPrices.key, key));
      await tx
        .insert(catalogPrices)
        .values({
          key,
          priceMonthly: input.priceMonthly,
          active: input.active,
          updatedAt: this.now(),
          updatedBy: actor.userId,
        })
        .onConflictDoUpdate({
          target: catalogPrices.key,
          set: {
            priceMonthly: input.priceMonthly,
            active: input.active,
            updatedAt: this.now(),
            updatedBy: actor.userId,
          },
        });
      await audit(
        tx,
        actor,
        {
          action: 'catalog_price_set',
          entity: 'catalog',
          entityId: key,
          before: before ? { priceMonthly: before.priceMonthly, active: before.active } : null,
          after: input,
        },
        this.now(),
      );
    });
    return this.catalog();
  }

  impact(remove: readonly string[]) {
    return removalImpact(this.manifests, remove);
  }

  // ------------------------------------------------------------ subscriptions

  /** Checks a selection like the runtime will; new keys must be on sale. Returns it normalized + priced. */
  private async checkSelection(selection: FeatureSelection, previous: FeatureSelection | null) {
    const sel = normalize(selection);
    const details: ErrorDetail[] = validateSelection(this.manifests, sel)
      .filter((i) => i.level === 'error')
      .map((i) => ({ path: 'selection', code: i.code, message: i.message }));
    const { prices, inactive } = await this.priceRows();
    const had = new Set([...(previous?.modules ?? []), ...(previous?.features ?? [])]);
    for (const k of [...sel.modules, ...sel.features]) {
      if (inactive.includes(k) && !had.has(k))
        details.push({
          path: 'selection',
          code: 'not_on_sale',
          message: `"${k}" is no longer sold`,
        });
    }
    if (details.length)
      throw new AppError('VALIDATION_FAILED', 'The feature selection is not valid', { details });
    return { selection: sel, catalogTotal: selectionPrice(this.tree, sel, prices) };
  }

  async subscriptions(clientId: string): Promise<Subscription[]> {
    await this.clients.row(this.db, clientId);
    const rows = await this.db
      .select()
      .from(subscriptions)
      .where(and(eq(subscriptions.clientId, clientId), isNull(subscriptions.deletedAt)))
      .orderBy(desc(subscriptions.startsOn), asc(subscriptions.id));
    return rows.map(subscriptionView);
  }

  async row(tx: ControlTx | ControlDb, id: string): Promise<SubscriptionRow> {
    const [row] = await tx
      .select()
      .from(subscriptions)
      .where(and(eq(subscriptions.id, id), isNull(subscriptions.deletedAt)));
    if (!row) throw notFound('Subscription');
    return row;
  }

  async get(id: string): Promise<Subscription> {
    return subscriptionView(await this.row(this.db, id));
  }

  async create(clientId: string, input: SubscriptionInput, actor: Actor): Promise<Subscription> {
    const checked = await this.checkSelection(input.selection as FeatureSelection, null);
    return this.db.transaction(async (tx) => {
      await this.clients.row(tx, clientId);
      const [row] = await tx
        .insert(subscriptions)
        .values({
          clientId,
          plan: input.plan,
          startsOn: input.startsOn,
          endsOn: input.endsOn,
          maxUsers: input.maxUsers,
          maxCompanies: input.maxCompanies,
          maxBranches: input.maxBranches,
          selection: checked.selection,
          amount: input.amount,
          catalogTotal: checked.catalogTotal,
          status: input.status ?? 'draft',
          notes: input.notes ?? null,
          createdBy: actor.userId,
          updatedBy: actor.userId,
        })
        .returning();
      await audit(
        tx,
        actor,
        {
          action: 'subscription_created',
          entity: 'subscription',
          entityId: row!.id,
          after: {
            clientId,
            plan: row!.plan,
            modules: checked.selection.modules,
            features: checked.selection.features,
            amount: row!.amount,
          },
        },
        this.now(),
      );
      return subscriptionView(row!);
    });
  }

  async update(
    id: string,
    version: number,
    input: SubscriptionInput,
    actor: Actor,
  ): Promise<Subscription> {
    const current = await this.row(this.db, id);
    const checked = await this.checkSelection(
      input.selection as FeatureSelection,
      current.selection,
    );
    return this.db.transaction(async (tx) => {
      const locked = await this.row(tx, id);
      if (locked.version !== version) throw stale(locked.version);
      const values = {
        plan: input.plan,
        startsOn: input.startsOn,
        endsOn: input.endsOn,
        maxUsers: input.maxUsers,
        maxCompanies: input.maxCompanies,
        maxBranches: input.maxBranches,
        selection: checked.selection,
        amount: input.amount,
        catalogTotal: checked.catalogTotal,
        status: input.status ?? locked.status,
        notes: input.notes ?? null,
      };
      const changes = diff(locked, values);
      const [row] = await tx
        .update(subscriptions)
        .set({
          ...values,
          updatedAt: this.now(),
          updatedBy: actor.userId,
          version: locked.version + 1,
        })
        .where(and(eq(subscriptions.id, id), eq(subscriptions.version, version)))
        .returning();
      if (!row) throw stale(locked.version);
      await audit(
        tx,
        actor,
        { action: 'subscription_updated', entity: 'subscription', entityId: id, ...changes },
        this.now(),
      );
      return subscriptionView(row);
    });
  }

  /** Subscriptions past their end date answer `expired` (read side; no job needed). */
  isExpired(sub: Subscription): boolean {
    return sub.endsOn < todayIn();
  }
}
