// What a user can be assigned to for data scopes (docs/09 §2.5): projects (scope `project`),
// warehouses, departments. Those records belong to optional modules (real_estate, inventory,
// hr_payroll), so core can't query them: each module registers a provider when it is enabled.
// A kind without a provider can't be assigned (the admin screen says the module is missing).
import type { AssignmentTarget, DataAssignmentKind } from '@nexus/contracts';
import type { Transaction } from '@nexus/db';

export interface AssignmentTargetProvider {
  kind: DataAssignmentKind;
  /** Up to 50 records matching `q` (code or name), active ones only. */
  search(tx: Transaction, q: string | undefined): Promise<AssignmentTarget[]>;
  /** The records with these ids that still exist (unknown ids are left out). */
  resolve(tx: Transaction, ids: string[]): Promise<AssignmentTarget[]>;
}

export class AssignmentTargetRegistry {
  private readonly providers = new Map<DataAssignmentKind, AssignmentTargetProvider>();

  register(provider: AssignmentTargetProvider): void {
    if (this.providers.has(provider.kind)) {
      throw new Error(`An assignment provider for "${provider.kind}" is already registered`);
    }
    this.providers.set(provider.kind, provider);
  }

  get(kind: DataAssignmentKind): AssignmentTargetProvider | undefined {
    return this.providers.get(kind);
  }
}
