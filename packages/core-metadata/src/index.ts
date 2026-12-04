// @nexus/core-metadata — metadata schemas (docs/03), validator, merger. Isomorphic (zod only).
export * from './action.js';
export * from './automation.js';
export * from './dashboard.js';
export * from './entity.js';
export * from './evaluator.js';
export * from './expr.js';
export * from './form.js';
export { type I18nText, I18nTextSchema, type MetadataLocale, resolveText } from './i18n-text.js';
export * from './keys.js';
export {
  IconNameFormatSchema,
  type Menu,
  type MenuGroup,
  MenuGroupSchema,
  type MenuItem,
  MenuItemSchema,
  MenuKeySchema,
  MenuPathSchema,
  menuPermission,
  MenuSchema,
  visibleMenu,
} from './menu.js';
export * from './overlay.js';
export {
  allFeaturesEnabled,
  buildPermissionCatalog,
  type CatalogDocumentType,
  type CatalogEntity,
  type CatalogEntry,
  type CatalogMessageTemplate,
  CRUD_ACTIONS,
  type CustomAction,
  defineModule,
  type DocumentType,
  DocumentTypeSchema,
  type EnabledFeatures,
  type EntityDeclaration,
  EntityDeclarationSchema,
  type EntityField,
  EntityFieldSchema,
  entityPermissions,
  type FeatureManifest,
  FeatureManifestSchema,
  matchesGlob,
  menuPermissions,
  MESSAGE_TEMPLATE_CHANNELS,
  type MessageTemplateChannel,
  type MessageTemplateDeclaration,
  MessageTemplateDeclarationSchema,
  type ModuleManifest,
  type ModuleManifestInput,
  ModuleManifestSchema,
  type PermissionCatalog,
  type PermissionDefinition,
  type PermissionDefinitionInput,
  PermissionDefinitionSchema,
  PermissionGlobSchema,
  PermissionKeySchema,
  type PermissionRisk,
  PermissionRiskSchema,
  READONLY_ACTIONS,
  RESET_POLICY_VALUES,
  RESOURCE_PERMISSION_KINDS,
  type ResourcePermissionKind,
  type StandardAction,
  VENDOR_LOCKED_PREFIX,
} from './permissions.js';
export * from './print-template.js';
export * from './report.js';
export * from './role-template.js';
export * from './settings.js';
export * from './view.js';
export * from './workflow.js';
