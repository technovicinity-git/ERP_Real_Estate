// What a module adds to a print template beyond the record and its child tables (P5-17): the
// customer statement needs the sale's dues and receipts with a running balance, the agreement
// its applicants and schedule. Keyed by template key; the provider runs after the record was read
// with the user's access (row scope, field access), and module providers check scope again
// through their own services.
import type { Request } from 'express';

export type PrintDataProvider = (
  req: Request,
  input: { entity: string; id: string; record: Record<string, unknown> },
) => Promise<Record<string, unknown>>;

export class PrintDataRegistry {
  private readonly providers = new Map<string, PrintDataProvider>();

  register(template: string, provider: PrintDataProvider): this {
    if (this.providers.has(template))
      throw new Error(`Print data for "${template}" is already registered`);
    this.providers.set(template, provider);
    return this;
  }

  get(template: string): PrintDataProvider | undefined {
    return this.providers.get(template);
  }
}
