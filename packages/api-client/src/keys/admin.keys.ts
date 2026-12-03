// Query keys for Access Control & user administration (11 §3.3 rule 2). Admin data is
// tenant-wide (not company-scoped) except the users list, whose row scope depends on the
// tab's company — its key carries the company.
import type { UsersListQuery } from '@nexus/contracts';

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
  sod: () => [...adminKeys.all, 'sod'] as const,
};
