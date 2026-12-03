// Access Control & user administration hooks (07 §4.6, P1-04b/c). Components never call the
// HTTP client directly (11 §3.3). Writes refresh what they change, and /auth/me: an admin may
// have changed their own permissions.
import {
  AdminCatalogResponseSchema,
  AdminCompaniesResponseSchema,
  AdminUserDetailSchema,
  AssignmentKindsResponseSchema,
  AssignmentTargetsResponseSchema,
  type AssignRoleRequest,
  type CloneRoleRequest,
  type CreateDelegationRequest,
  type CreateRoleRequest,
  type CreateSodRuleRequest,
  type CreateUserRequest,
  type DataAssignmentKind,
  DelegationsResponseSchema,
  EffectivePermissionsResponseSchema,
  type FieldRule,
  HistoryResponseSchema,
  ImportPreviewResponseSchema,
  type ImportRoleRequest,
  OverridesResponseSchema,
  RbacChangesResponseSchema,
  type RbacChangeStatus,
  RbacSettingsSchema,
  RbacWriteResponseSchema,
  RoleDetailSchema,
  type RoleExport,
  type RoleGrant,
  RoleListResponseSchema,
  type SetDataAssignmentsRequest,
  type SetOverrideRequest,
  type SetUserCompaniesRequest,
  SodRulesResponseSchema,
  type UpdateRoleRequest,
  type UpdateSodRuleRequest,
  type UpdateUserRequest,
  UserDataAssignmentsResponseSchema,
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

/**
 * A write may come back 202 with `pending` (09 §2.7): it waits for a second administrator
 * and nothing changed yet. Screens check `result.pending` to say so.
 */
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
    onSuccess: () =>
      refresh(adminKeys.role(id), adminKeys.roles(), adminKeys.users(), adminKeys.changes()),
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
    onSuccess: () =>
      refresh(adminKeys.user(userId), adminKeys.roles(), adminKeys.users(), adminKeys.changes()),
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
    onSuccess: () => refresh(adminKeys.user(userId), adminKeys.changes()),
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

// ------------------------------------------------------ export / import (P1-04c)

/** Downloads a role file; resolves with the Blob and a file name. */
export function useExportRole() {
  const http = useHttp();
  return useMutation({
    mutationFn: async ({
      id,
      key,
      format,
    }: {
      id: string;
      key: string;
      format: 'json' | 'xlsx';
    }) => {
      const blob = (await http.get(`/admin/roles/${id}/export`, {
        query: { format },
        responseType: 'blob',
      })) as Blob;
      return { blob, fileName: `role-${key}.${format}` };
    },
  });
}

export function useImportPreview() {
  const http = useHttp();
  return useMutation({
    mutationFn: (file: File) =>
      http.post('/admin/roles/import/preview', {
        file,
        schema: ImportPreviewResponseSchema,
      }),
    meta: SCREEN_HANDLES,
  });
}

export function useImportRole() {
  const http = useHttp();
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (body: ImportRoleRequest) =>
      http.post('/admin/roles/import', { body, schema: RbacWriteResponseSchema }),
    meta: SCREEN_HANDLES,
    onSuccess: () => refresh(adminKeys.roles(), adminKeys.changes(), adminKeys.users()),
  });
}

/** The two role files of a comparison are just role details: see `useRole`. */
export type { RoleExport };

// ------------------------------------------------------------- approvals (P1-04c)

export function useRbacChanges(status?: RbacChangeStatus) {
  const http = useHttp();
  return useQuery({
    queryKey: adminKeys.changes(status),
    queryFn: ({ signal }) =>
      http.get('/admin/rbac/changes', {
        schema: RbacChangesResponseSchema,
        signal,
        ...(status ? { query: { status } } : {}),
      }),
    staleTime: STALE,
  });
}

export function useDecideChange() {
  const http = useHttp();
  const refresh = useRefresh();
  return useMutation({
    mutationFn: ({
      id,
      decision,
      note,
    }: {
      id: string;
      decision: 'approve' | 'reject' | 'cancel';
      note?: string;
    }) =>
      http.post(`/admin/rbac/changes/${id}/${decision}`, {
        ...(decision === 'cancel' ? {} : { body: note ? { note } : {} }),
      }),
    meta: SCREEN_HANDLES,
    onSuccess: () =>
      refresh(adminKeys.changes(), adminKeys.roles(), adminKeys.users(), adminKeys.rbacSettings()),
  });
}

export function useRbacSettings() {
  const http = useHttp();
  return useQuery({
    queryKey: adminKeys.rbacSettings(),
    queryFn: ({ signal }) =>
      http.get('/admin/rbac/settings', { schema: RbacSettingsSchema, signal }),
    staleTime: STALE,
  });
}

export function useSetRbacSettings() {
  const http = useHttp();
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (highRiskApproval: boolean) =>
      http.put('/admin/rbac/settings', {
        body: { highRiskApproval },
        schema: RbacWriteResponseSchema,
      }),
    meta: SCREEN_HANDLES,
    onSuccess: () => refresh(adminKeys.rbacSettings(), adminKeys.changes()),
  });
}

// ------------------------------------------------------------ delegation (P1-04c)

export function useDelegations(userId: string, enabled = true) {
  const http = useHttp();
  return useQuery({
    queryKey: adminKeys.userDelegations(userId),
    queryFn: ({ signal }) =>
      http.get(`/admin/users/${userId}/delegations`, { schema: DelegationsResponseSchema, signal }),
    enabled,
  });
}

export function useCreateDelegation() {
  const http = useHttp();
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (body: CreateDelegationRequest) =>
      http.post('/admin/delegations', { body, schema: RbacWriteResponseSchema }),
    meta: SCREEN_HANDLES,
    onSuccess: (_d, body) =>
      refresh(adminKeys.user(body.fromUserId), adminKeys.user(body.toUserId), adminKeys.changes()),
  });
}

export function useRevokeDelegation() {
  const http = useHttp();
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (id: string) => http.delete(`/admin/delegations/${id}`),
    meta: SCREEN_HANDLES,
    onSuccess: () => refresh(adminKeys.users()),
  });
}

// ------------------------------------------------------ data assignments (P1-04c)

export function useAssignmentKinds() {
  const http = useHttp();
  return useQuery({
    queryKey: adminKeys.assignmentKinds(),
    queryFn: ({ signal }) =>
      http.get('/admin/data-assignments/kinds', { schema: AssignmentKindsResponseSchema, signal }),
    staleTime: Infinity, // which modules are installed changes only with a new package
  });
}

export function useAssignmentTargets(kind: DataAssignmentKind, q: string, enabled = true) {
  const http = useHttp();
  return useQuery({
    queryKey: adminKeys.assignmentTargets(kind, q),
    queryFn: ({ signal }) =>
      http.get('/admin/data-assignments/targets', {
        schema: AssignmentTargetsResponseSchema,
        signal,
        query: { kind, ...(q ? { q } : {}) },
      }),
    enabled,
    placeholderData: keepPreviousData,
  });
}

export function useDataAssignments(userId: string, enabled = true) {
  const http = useHttp();
  return useQuery({
    queryKey: adminKeys.userAssignments(userId),
    queryFn: ({ signal }) =>
      http.get(`/admin/users/${userId}/data-assignments`, {
        schema: UserDataAssignmentsResponseSchema,
        signal,
      }),
    enabled,
  });
}

export function useSetDataAssignments(userId: string) {
  const http = useHttp();
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (body: SetDataAssignmentsRequest) =>
      http.put(`/admin/users/${userId}/data-assignments`, { body }),
    meta: SCREEN_HANDLES,
    onSuccess: () => refresh(adminKeys.userAssignments(userId), adminKeys.user(userId)),
  });
}
