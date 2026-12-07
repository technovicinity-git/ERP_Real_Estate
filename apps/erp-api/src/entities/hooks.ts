// Server hooks for metadata entities (docs/07 §4.3, 03 §3 `hooks`, P2-07): module code that
// runs inside the generic CRUD transaction, so module rules apply even through `/e/:entity`.
// An entity lists hook keys in its metadata; modules register implementations by key. A
// declared key nobody registered is a bug: the request fails (500) instead of skipping a rule.
import { AppError } from '@nexus/contracts';
import type { EntityDefinition } from '@nexus/core-metadata';
import type { RepoContext } from '@nexus/db';

export interface HookContext {
  repo: RepoContext;
  entity: EntityDefinition;
  /** The record after the change (flat field values). */
  record: Record<string, unknown>;
  /** Before the change (update/delete); null on create. */
  previous: Record<string, unknown> | null;
  /** Field keys the request changes. */
  changed: string[];
  /**
   * Child table rows the request writes, by table field key (before create/update; a table the
   * request leaves out is not here: its rows stay as they are).
   */
  children?: Record<string, Record<string, unknown>[]>;
}

export interface EntityHook {
  /** Throw AppError (VALIDATION_FAILED / BUSINESS_RULE) to refuse; may set derived values. */
  beforeCreate?(ctx: HookContext): Promise<void> | void;
  beforeUpdate?(ctx: HookContext): Promise<void> | void;
  beforeDelete?(ctx: HookContext): Promise<void> | void;
  afterCreate?(ctx: HookContext): Promise<void> | void;
  afterUpdate?(ctx: HookContext): Promise<void> | void;
  afterDelete?(ctx: HookContext): Promise<void> | void;
}

export type HookPhase = keyof EntityHook;

export class EntityHookRegistry {
  private readonly hooks = new Map<string, EntityHook>();

  register(key: string, hook: EntityHook): this {
    if (this.hooks.has(key)) throw new Error(`Hook "${key}" registered twice`);
    this.hooks.set(key, hook);
    return this;
  }

  has(key: string): boolean {
    return this.hooks.has(key);
  }

  /** Keys an entity declares that no module registered (checked at boot, logged). */
  missing(entities: readonly EntityDefinition[]): string[] {
    return [...new Set(entities.flatMap((e) => e.hooks))].filter((k) => !this.hooks.has(k));
  }

  async run(phase: HookPhase, ctx: HookContext): Promise<void> {
    for (const key of ctx.entity.hooks) {
      const hook = this.hooks.get(key);
      if (!hook)
        throw new AppError('INTERNAL', `Hook "${key}" of ${ctx.entity.key} is not registered`);
      await hook[phase]?.(ctx);
    }
  }
}
