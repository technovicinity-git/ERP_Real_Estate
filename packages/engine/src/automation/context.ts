// Values a module adds to an automation run (P5-17). An automation sees its record's own fields;
// a reminder also needs facts that live elsewhere — the customer's phone, what is overdue, the
// days to the next due. A module registers a provider per entity; the engine calls it for the
// record (record and schedule triggers) or for the event's aggregate (event triggers), and the
// values are available to the condition and expressions as `facts.*` (`{"var":
// "facts.customerPhone"}`; the metadata check allows that root in automations) and to
// message templates (`{{customerPhone}}`). They never replace the record's own fields.
import type { RepoContext } from '@nexus/db';

export type AutomationContextProvider = (
  repo: RepoContext,
  recordId: string,
  record: Record<string, unknown>,
) => Promise<Record<string, unknown> | null>;

export class AutomationContextRegistry {
  private readonly providers = new Map<string, AutomationContextProvider>();

  register(entity: string, provider: AutomationContextProvider): this {
    if (this.providers.has(entity))
      throw new Error(`An automation context for "${entity}" is already registered`);
    this.providers.set(entity, provider);
    return this;
  }

  /** The extra values for a record ({} without a provider). */
  async values(
    entity: string,
    repo: RepoContext,
    recordId: string,
    record: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const provider = this.providers.get(entity);
    if (!provider) return {};
    const extra = (await provider(repo, recordId, record)) ?? {};
    // The record's own fields win.
    return Object.fromEntries(Object.entries(extra).filter(([k]) => !(k in record)));
  }
}
