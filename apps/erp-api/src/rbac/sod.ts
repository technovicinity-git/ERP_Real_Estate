// Segregation of duties (docs/09 §2.7): conflicting permission pairs that one role or one user
// must not hold together. Pure detection here; RbacAdminService applies it on every write that
// adds permissions (role permissions, role assignment, allow override).
import { AppError, type SodWarning } from '@nexus/contracts';

export interface SodRuleView {
  id: string;
  name: { en: string; bn?: string | undefined };
  permissionA: string;
  permissionB: string;
  mode: 'warn' | 'block';
  active: boolean;
}

export interface SodConflicts {
  blocked: SodRuleView[];
  warned: SodRuleView[];
}

/** Active rules whose two permissions are both in `keys`. */
export function findSodConflicts(
  keys: ReadonlySet<string>,
  rules: readonly SodRuleView[],
): SodConflicts {
  const hit = rules.filter((r) => r.active && keys.has(r.permissionA) && keys.has(r.permissionB));
  return {
    blocked: hit.filter((r) => r.mode === 'block'),
    warned: hit.filter((r) => r.mode === 'warn'),
  };
}

/** Throws 422 BUSINESS_RULE `sod_conflict` for blocking rules; returns the warnings. */
export function enforceSod(conflicts: SodConflicts, path: string): SodWarning[] {
  if (conflicts.blocked.length) {
    throw new AppError(
      'BUSINESS_RULE',
      'This change would give conflicting permissions (separation of duties)',
      {
        rule: 'sod_conflict',
        details: conflicts.blocked.map((r) => ({
          path,
          code: 'sod_conflict',
          message: `${r.name.en}: ${r.permissionA} + ${r.permissionB}`,
        })),
      },
    );
  }
  return conflicts.warned.map((r) => ({
    ruleId: r.id,
    name: r.name,
    permissionA: r.permissionA,
    permissionB: r.permissionB,
  }));
}
