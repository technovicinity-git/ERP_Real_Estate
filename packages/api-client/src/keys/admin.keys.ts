// Query keys for Access Control & user administration (11 §3.3 rule 2). Admin data is
// tenant-wide (not company-scoped) except the users list, whose row scope depends on the
// tab's company — its key carries the company.
import type { DataAssignmentKind, RbacChangeStatus, UsersListQuery } from '@nexus/contracts';

export const adminKeys = {
  all: ['admin'] as const,
  catalog: () => [...adminKeys.all, 'catalog'] as const,
  companies: () => [...adminKeys.all, 'companies'] as const,
  roles: () => [...adminKeys.all, 'roles'] as const,
  role: (id: string) => [...adminKeys.roles(), id] as const,
  roleHistory: (id: string) => [...adminKeys.role(id), 'history'] as const,
  users: () => [...adminKeys.all, 'users'] as const,
  userList: (companyId: string | null, query: Partial<UsersListQuery>) =>
    [...adminKeys.users(), 'list', companyId, query] as const,
  user: (id: string) => [...adminKeys.users(), id] as const,
  userRoles: (id: string) => [...adminKeys.user(id), 'roles'] as const,
  userOverrides: (id: string) => [...adminKeys.user(id), 'overrides'] as const,
  userEffective: (id: string, companyId: string | null) =>
    [...adminKeys.user(id), 'effective', companyId] as const,
  userHistory: (id: string) => [...adminKeys.user(id), 'history'] as const,
  userDelegations: (id: string) => [...adminKeys.user(id), 'delegations'] as const,
  userAssignments: (id: string) => [...adminKeys.user(id), 'assignments'] as const,
  sod: () => [...adminKeys.all, 'sod'] as const,
  /** No status: the prefix of every changes list (what writes invalidate). */
  changes: (status?: RbacChangeStatus) =>
    status
      ? ([...adminKeys.all, 'changes', status] as const)
      : ([...adminKeys.all, 'changes'] as const),
  rbacSettings: () => [...adminKeys.all, 'rbac-settings'] as const,
  assignmentKinds: () => [...adminKeys.all, 'assignment-kinds'] as const,
  assignmentTargets: (kind: DataAssignmentKind, q: string) =>
    [...adminKeys.all, 'assignment-targets', kind, q] as const,
};
