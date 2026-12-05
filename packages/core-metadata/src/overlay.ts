// Overlay packages (docs/03 §13, P2-01): the client's configuration from Studio as a list of
// operations on the base metadata. This checks each operation's SHAPE; applying them in order,
// refusing what references unlicensed modules and validating the merged result is P2-04.
import { z } from 'zod';

import { AutomationSchema } from './automation.js';
import { DashboardSchema } from './dashboard.js';
import {
  EntityDefinitionObjectSchema,
  EntityDefinitionSchema,
  FieldDefinitionObjectSchema,
  FieldDefinitionSchema,
} from './entity.js';
import { FormDefinitionSchema } from './form.js';
import { EntityKeySchema, FieldKeySchema, ObjectKeySchema } from './keys.js';
import { MenuSchema } from './menu.js';
import { DocumentTypeSchema, MessageTemplateDeclarationSchema } from './permissions.js';
import { PrintTemplateSchema } from './print-template.js';
import { ReportDefinitionSchema } from './report.js';
import { RoleTemplateSchema } from './role-template.js';
import { TranslationSchema } from './settings.js';
import { ViewDefinitionSchema } from './view.js';
import { WorkflowDefinitionSchema } from './workflow.js';

/** Number series metadata = a document type's default numbering (P1-09). */
export const NumberSeriesDefinitionSchema = DocumentTypeSchema;
export type NumberSeriesDefinition = z.infer<typeof NumberSeriesDefinitionSchema>;
/** Notification templates = message templates (P1-10). */
export const NotificationTemplateSchema = MessageTemplateDeclarationSchema;
export type NotificationTemplate = z.infer<typeof NotificationTemplateSchema>;

/** What `patchField` may change (never key, type or storage). */
export const FieldPatchSchema = FieldDefinitionObjectSchema.omit({
  key: true,
  type: true,
  storage: true,
})
  .partial()
  .refine((p) => Object.keys(p).length > 0, 'An empty patch');

export const EntityPatchSchema = EntityDefinitionObjectSchema.pick({
  label: true,
  labelPlural: true,
  titleField: true,
  searchFields: true,
  numberSeries: true,
  workflow: true,
  auditLevel: true,
})
  .partial()
  .refine((p) => Object.keys(p).length > 0, 'An empty patch');

const op = <T extends string, S extends z.ZodRawShape>(name: T, shape: S) =>
  z.strictObject({ op: z.literal(name), ...shape });

const KeyRef = { key: ObjectKeySchema };

export const OverlayOperationSchema = z.discriminatedUnion('op', [
  op('addField', { entity: EntityKeySchema, field: FieldDefinitionSchema }),
  op('patchField', { entity: EntityKeySchema, field: FieldKeySchema, patch: FieldPatchSchema }),
  op('hideField', { entity: EntityKeySchema, field: FieldKeySchema }),
  op('reorderFields', { entity: EntityKeySchema, order: z.array(FieldKeySchema).min(1).max(500) }),
  op('archiveField', { entity: EntityKeySchema, field: FieldKeySchema }),
  op('addEntity', { entity: EntityDefinitionSchema }),
  op('patchEntity', { entity: EntityKeySchema, patch: EntityPatchSchema }),
  op('putForm', { form: FormDefinitionSchema }),
  op('putView', { view: ViewDefinitionSchema }),
  op('putWorkflow', { workflow: WorkflowDefinitionSchema }),
  op('putAutomation', { automation: AutomationSchema }),
  op('putReport', { report: ReportDefinitionSchema }),
  op('putDashboard', { dashboard: DashboardSchema }),
  op('putMenu', { menu: MenuSchema }),
  op('putPrintTemplate', { template: PrintTemplateSchema }),
  op('putNumberSeries', { numberSeries: NumberSeriesDefinitionSchema }),
  op('putNotificationTemplate', { template: NotificationTemplateSchema }),
  op('putRoleTemplate', { roleTemplate: RoleTemplateSchema }),
  op('hideForm', KeyRef),
  op('hideView', KeyRef),
  op('hideWorkflow', KeyRef),
  op('hideAutomation', KeyRef),
  op('hideReport', KeyRef),
  op('hideDashboard', KeyRef),
  op('hidePrintTemplate', KeyRef),
  op('hideNotificationTemplate', KeyRef),
  op('hideRoleTemplate', KeyRef),
  op('hideMenuItem', KeyRef),
  op('setSetting', {
    key: z.string().regex(/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/),
    value: z.unknown(),
  }),
  op('putTranslation', { translation: TranslationSchema }),
]);
export type OverlayOperation = z.infer<typeof OverlayOperationSchema>;
export const OVERLAY_OPERATIONS = OverlayOperationSchema.options.map((o) => o.shape.op.value);

/** `>=1.2.0 <2.0.0`, `^1.4.0`, `1.2.3` — comparators separated by spaces. */
export const SemverRangeSchema = z
  .string()
  .max(100)
  .regex(
    /^(\^|~|>=|<=|>|<|=)?\d+\.\d+\.\d+( +(>=|<=|>|<|=)?\d+\.\d+\.\d+)*$/,
    'Use a semver range like ">=1.2.0 <2.0.0"',
  );

export const OverlayPackageSchema = z.object({
  packageVersion: z.number().int().min(1),
  requiresRuntime: SemverRangeSchema,
  operations: z.array(OverlayOperationSchema).max(10_000),
});
export type OverlayPackage = z.infer<typeof OverlayPackageSchema>;
export type OverlayPackageInput = z.input<typeof OverlayPackageSchema>;
