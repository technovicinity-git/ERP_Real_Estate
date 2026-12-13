// @nexus/core-metadata — metadata schemas (docs/03), validator, merger. Isomorphic (zod only).
export * from './action.js';
export * from './automation.js';
export * from './dashboard.js';
export * from './defaults.js';
export * from './effective.js';
export * from './entity.js';
export * from './evaluator.js';
export * from './expr.js';
export * from './field-values.js';
export * from './form.js';
export { type I18nText, I18nTextSchema, type MetadataLocale, resolveText } from './i18n-text.js';
export * from './keys.js';
export * from './loader.js';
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
export * from './merge.js';
export * from './module-manifest.js';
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
  type DerivedPermission,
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
  type FeatureOwns,
  featureOwnsPermission,
  FeatureOwnsSchema,
  matchesGlob,
  menuPermissions,
  MESSAGE_TEMPLATE_CHANNELS,
  type MessageTemplateChannel,
  type MessageTemplateDeclaration,
  MessageTemplateDeclarationSchema,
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
  selectionMode,
  type StandardAction,
  VENDOR_LOCKED_PREFIX,
} from './permissions.js';
export * from './print-template.js';
export * from './record-rules.js';
export * from './report.js';
export * from './role-template.js';
export * from './rule-builder.js';
export * from './sample-data.js';
export * from './selection.js';
export * from './settings.js';
export * from './studio-checks.js';
export * from './view.js';
export * from './workflow.js';
