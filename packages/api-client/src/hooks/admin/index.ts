// Access Control & user administration hooks (07 §4.6, P1-04b). Components never call the
// HTTP client directly (11 §3.3). Writes refresh what they change, and /auth/me: an admin may
// have changed their own permissions.
import {
  AdminCatalogResponseSchema,
  AdminCompaniesResponseSchema,
  AdminUserDetailSchema,
  type AssignRoleRequest,
  type CloneRoleRequest,
  type CreateRoleRequest,
  type CreateSodRuleRequest,
  type CreateUserRequest,
  EffectivePermissionsResponseSchema,
  type FieldRule,
  HistoryResponseSchema,
  OverridesResponseSchema,
  RbacWriteResponseSchema,
  RoleDetailSchema,
  type RoleGrant,
  RoleListResponseSchema,
  type SetOverrideRequest,
  type SetUserCompaniesRequest,
  SodRulesResponseSchema,
  type UpdateRoleRequest,
  type UpdateSodRuleRequest,
  type UpdateUserRequest,
  UserRolesResponseSchema,
  type UsersListQuery,
  UsersListResponseSchema,
} from '@nexus/contracts';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { adminKeys } from '../../keys/admin.keys.js';
import { authKeys } from '../../keys/auth.keys.js';
import { useHttp } from '../../provider.js';

const STALE = 30_000;

/** Write errors (validation, SoD 422, 409 guards) are shown by the screen, not as toasts. */
const SCREEN_HANDLES = { silent: true } as const;

function useRefresh() {
  const queryClient = useQueryClient();
  return (...keys: (readonly unknown[])[]) =>
    Promise.all([
      ...keys.map((queryKey) => queryClient.invalidateQueries({ queryKey })),
      queryClient.invalidateQueries({ queryKey: authKeys.me() }),
    ]);
}

// ---------------------------------------------------------------- catalog

export function useAdminCatalog() {
  const http = useHttp();
  return useQuery({
    queryKey: adminKeys.catalog(),
    queryFn: ({ signal }) =>
      http.get('/admin/permissions/catalog', { schema: AdminCatalogResponseSchema, signal }),
    staleTime: Infinity, // built at boot; changes only with a new license/package
  });
}

export function useAdminCompanies() {
  const http = useHttp();
  return useQuery({
    queryKey: adminKeys.companies(),
    queryFn: ({ signal }) =>
      http.get('/admin/companies', { schema: AdminCompaniesResponseSchema, signal }),
    staleTime: 5 * 60_000,
  });
}

// ------------------------------------------------------------------ roles

export function useRoles() {
  const http = useHttp();
  return useQuery({
    queryKey: adminKeys.roles(),
    queryFn: ({ signal }) => http.get('/admin/roles', { schema: RoleListResponseSchema, signal }),
    staleTime: STALE,
  });
}

export function useRole(id: string) {
  const http = useHttp();
  return useQuery({
    queryKey: adminKeys.role(id),
    queryFn: ({ signal }) => http.get(`/admin/roles/${id}`, { schema: RoleDetailSchema, signal }),
    staleTime: STALE,
  });
}

export function useRoleHistory(id: string, enabled = true) {
  const http = useHttp();
  return useQuery({
    queryKey: adminKeys.roleHistory(id),
    queryFn: ({ signal }) =>
      http.get(`/admin/roles/${id}/history`, { schema: HistoryResponseSchema, signal }),
    enabled,
  });
}

export function useCreateRole() {
  const http = useHttp();
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (body: CreateRoleRequest) =>
      http.post('/admin/roles', { body, schema: RbacWriteResponseSchema }),
    meta: SCREEN_HANDLES,
    onSuccess: () => refresh(adminKeys.roles()),
  });
}

export function useCloneRole() {
  const http = useHttp();
  const refresh = useRefresh();
  return useMutation({
    mutationFn: ({ id, ...body }: CloneRoleRequest & { id: string }) =>
      http.post(`/admin/roles/${id}/clone`, { body, schema: RbacWriteResponseSchema }),
    meta: SCREEN_HANDLES,
    onSuccess: () => refresh(adminKeys.roles()),
  });
}

export function useUpdateRole() {
  const http = useHttp();
  const refresh = useRefresh();
  return useMutation({
    mutationFn: ({ id, ...body }: UpdateRoleRequest & { id: string }) =>
      http.patch(`/admin/roles/${id}`, { body }),
    meta: SCREEN_HANDLES,
    onSuccess: (_d, { id }) => refresh(adminKeys.roles(), adminKeys.role(id)),
  });
}

export function useDeleteRole() {
  const http = useHttp();
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (id: string) => http.delete(`/admin/roles/${id}`),
    meta: SCREEN_HANDLES,
    onSuccess: () => refresh(adminKeys.roles()),
  });
}

export function useSetRolePermissions(id: string) {
  const http = useHttp();
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (grants: RoleGrant[]) =>
      http.put(`/admin/roles/${id}/permissions`, {
        body: { grants },
        schema: RbacWriteResponseSchema,
      }),
    meta: SCREEN_HANDLES,
    onSuccess: () => refresh(adminKeys.role(id), adminKeys.roles(), adminKeys.users()),
  });
}

export function useSetRoleFieldAccess(id: string) {
  const http = useHttp();
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (rules: FieldRule[]) =>
      http.put(`/admin/roles/${id}/field-access`, { body: { rules } }),
    meta: SCREEN_HANDLES,
    onSuccess: () => refresh(adminKeys.role(id), adminKeys.users()),
  });
}

// ------------------------------------------------------------------ users

export function useAdminUsers(companyId: string | null, query: Partial<UsersListQuery>) {
  const http = useHttp();
  return useQuery({
    queryKey: adminKeys.userList(companyId, query),
    queryFn: ({ signal }) =>
      http.get('/admin/users', {
        schema: UsersListResponseSchema,
        signal,
        query: Object.fromEntries(
          Object.entries(query).filter(([, v]) => v !== undefined && v !== ''),
        ),
      }),
    staleTime: STALE,
    placeholderData: keepPreviousData, // no flash between pages/searches
  });
}

export function useAdminUser(id: string) {
  const http = useHttp();
  return useQuery({
    queryKey: adminKeys.user(id),
    queryFn: ({ signal }) =>
      http.get(`/admin/users/${id}`, { schema: AdminUserDetailSchema, signal }),
    staleTime: STALE,
  });
}

export function useCreateUser() {
  const http = useHttp();
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (body: CreateUserRequest) =>
      http.post('/admin/users', { body, schema: RbacWriteResponseSchema }),
    meta: SCREEN_HANDLES,
    onSuccess: () => refresh(adminKeys.users()),
  });
}

export function useUpdateUser(id: string) {
  const http = useHttp();
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (body: UpdateUserRequest) => http.patch(`/admin/users/${id}`, { body }),
    meta: SCREEN_HANDLES,
    onSuccess: () => refresh(adminKeys.users()),
  });
}

export function useUnlockUser(id: string) {
  const http = useHttp();
  const refresh = useRefresh();
  return useMutation({
    mutationFn: () => http.post(`/admin/users/${id}/unlock`),
    meta: SCREEN_HANDLES,
    onSuccess: () => refresh(adminKeys.users()),
  });
}

export function useRevokeUserSessions(id: string) {
  const http = useHttp();
  const refresh = useRefresh();
  return useMutation({
    mutationFn: () => http.post(`/admin/users/${id}/sessions/revoke`),
    meta: SCREEN_HANDLES,
    onSuccess: () => refresh(adminKeys.userHistory(id)),
  });
}

export function useSetUserCompanies(id: string) {
  const http = useHttp();
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (body: SetUserCompaniesRequest) =>
      http.put(`/admin/users/${id}/companies`, { body }),
    meta: SCREEN_HANDLES,
    onSuccess: () => refresh(adminKeys.users()),
  });
}

export function useUserHistory(id: string, enabled = true) {
  const http = useHttp();
  return useQuery({
    queryKey: adminKeys.userHistory(id),
    queryFn: ({ signal }) =>
      http.get(`/admin/users/${id}/history`, { schema: HistoryResponseSchema, signal }),
    enabled,
  });
}

export function useUserRoles(id: string, enabled = true) {
  const http = useHttp();
  return useQuery({
    queryKey: adminKeys.userRoles(id),
    queryFn: ({ signal }) =>
      http.get(`/admin/users/${id}/roles`, { schema: UserRolesResponseSchema, signal }),
    enabled,
  });
}

export function useAssignRole(userId: string) {
  const http = useHttp();
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (body: AssignRoleRequest) =>
      http.post(`/admin/users/${userId}/roles`, { body, schema: RbacWriteResponseSchema }),
    meta: SCREEN_HANDLES,
    onSuccess: () => refresh(adminKeys.user(userId), adminKeys.roles(), adminKeys.users()),
  });
}

export function useUnassignRole(userId: string) {
  const http = useHttp();
  const refresh = useRefresh();
  return useMutation({
    mutationFn: ({ roleId, companyId }: AssignRoleRequest) =>
      http.delete(`/admin/users/${userId}/roles`, {
        query: { roleId, companyId: companyId ?? 'all' },
      }),
    meta: SCREEN_HANDLES,
    onSuccess: () => refresh(adminKeys.user(userId), adminKeys.roles(), adminKeys.users()),
  });
}

export function useUserOverrides(id: string, enabled = true) {
  const http = useHttp();
  return useQuery({
    queryKey: adminKeys.userOverrides(id),
    queryFn: ({ signal }) =>
      http.get(`/admin/users/${id}/overrides`, { schema: OverridesResponseSchema, signal }),
    enabled,
  });
}

export function useSetOverride(userId: string) {
  const http = useHttp();
  const refresh = useRefresh();
  return useMutation({
    mutationFn: ({ key, ...body }: SetOverrideRequest & { key: string }) =>
      http.put(`/admin/users/${userId}/overrides/${encodeURIComponent(key)}`, {
        body,
        schema: RbacWriteResponseSchema,
      }),
    meta: SCREEN_HANDLES,
    onSuccess: () => refresh(adminKeys.user(userId)),
  });
}

export function useRemoveOverride(userId: string) {
  const http = useHttp();
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (key: string) =>
      http.delete(`/admin/users/${userId}/overrides/${encodeURIComponent(key)}`),
    meta: SCREEN_HANDLES,
    onSuccess: () => refresh(adminKeys.user(userId)),
  });
}

export function useEffectivePermissions(userId: string, companyId: string | null, enabled = true) {
  const http = useHttp();
  return useQuery({
    queryKey: adminKeys.userEffective(userId, companyId),
    queryFn: ({ signal }) =>
      http.get(`/admin/users/${userId}/effective`, {
        schema: EffectivePermissionsResponseSchema,
        signal,
        ...(companyId ? { query: { companyId } } : {}),
      }),
    enabled,
  });
}

// --------------------------------------------------------------------- SoD

export function useSodRules() {
  const http = useHttp();
  return useQuery({
    queryKey: adminKeys.sod(),
    queryFn: ({ signal }) =>
      http.get('/admin/sod-rules', { schema: SodRulesResponseSchema, signal }),
    staleTime: STALE,
  });
}

export function useCreateSodRule() {
  const http = useHttp();
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (body: CreateSodRuleRequest) =>
      http.post('/admin/sod-rules', { body, schema: RbacWriteResponseSchema }),
    meta: SCREEN_HANDLES,
    onSuccess: () => refresh(adminKeys.sod()),
  });
}

export function useUpdateSodRule() {
  const http = useHttp();
  const refresh = useRefresh();
  return useMutation({
    mutationFn: ({ id, ...body }: UpdateSodRuleRequest & { id: string }) =>
      http.patch(`/admin/sod-rules/${id}`, { body }),
    meta: SCREEN_HANDLES,
    onSuccess: () => refresh(adminKeys.sod()),
  });
}

export function useDeleteSodRule() {
  const http = useHttp();
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (id: string) => http.delete(`/admin/sod-rules/${id}`),
    meta: SCREEN_HANDLES,
    onSuccess: () => refresh(adminKeys.sod()),
  });
}
