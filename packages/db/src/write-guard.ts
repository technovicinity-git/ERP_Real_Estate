// The repository write path's license check (docs/05 §3.3: guards in several places, so removing
// one is not enough). The runtime installs a guard at boot (`@nexus/licensing` assertActive);
// every repository insert/update/delete/restore calls it. Tests and tools run without one.
export type WriteGuard = (
  entity: string,
  operation: 'insert' | 'update' | 'delete' | 'restore',
) => void;

let guard: WriteGuard | null = null;

export function setWriteGuard(fn: WriteGuard | null): void {
  guard = fn;
}

export function assertWriteAllowed(entity: string, operation: Parameters<WriteGuard>[1]): void {
  guard?.(entity, operation);
}
