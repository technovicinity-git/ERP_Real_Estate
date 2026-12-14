// @nexus/api-client — typed fetch wrapper, QueryClient defaults, query-key factories and
// TanStack Query custom hooks (docs/11 §3.3). Components use the hooks, never fetch.
export * from './errors.js';
export * from './hooks/accounting/index.js';
export * from './hooks/admin/index.js';
export {
  ensureCsrf,
  type Permissions,
  useCan,
  useChangePassword,
  useDisableMfa,
  useEnableMfa,
  useForgotPassword,
  useLogin,
  useLogout,
  useMe,
  usePermissions,
  useRegenerateRecoveryCodes,
  useResetPassword,
  useStartMfaSetup,
  useStartViewAs,
  useStopViewAs,
  useSwitchDefaultCompany,
  useVerifyMfa,
} from './hooks/auth/index.js';
export * from './hooks/bd/index.js';
export * from './hooks/crm/index.js';
export { type CreateRecordOptions, useCreateRecord } from './hooks/entity/useCreateRecord.js';
export { useEntityList } from './hooks/entity/useEntityList.js';
export { useEntityRecord } from './hooks/entity/useEntityRecord.js';
export { type UpdateRecordInput, useUpdateRecord } from './hooks/entity/useUpdateRecord.js';
export * from './hooks/feedback/index.js';
export * from './hooks/files/index.js';
export * from './hooks/group-housing/index.js';
export * from './hooks/hr/index.js';
export * from './hooks/imports/index.js';
export * from './hooks/inventory/index.js';
export * from './hooks/messaging/index.js';
export * from './hooks/meta/index.js';
export * from './hooks/notifications/index.js';
export * from './hooks/numbering/index.js';
export * from './hooks/payments/index.js';
export * from './hooks/print/index.js';
export * from './hooks/purchase/index.js';
export * from './hooks/real-estate/index.js';
export * from './hooks/reports/index.js';
export * from './hooks/sales/index.js';
export * from './hooks/setup/index.js';
export * from './hooks/workflow/index.js';
export * from './http.js';
export * from './idempotency.js';
export * from './keys/admin.keys.js';
export * from './keys/auth.keys.js';
export * from './keys/entity.keys.js';
export * from './provider.js';
export * from './query-client.js';
