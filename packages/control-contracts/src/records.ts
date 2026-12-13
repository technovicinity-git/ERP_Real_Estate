// Control Plane records (docs/04 §1–2, P3-02/P3-02b/P3-04): clients, instances, the module
// catalog, subscriptions with their feature selection, licenses, activations, heartbeats, alerts.
// Money is an exact decimal string (AGENTS rule 5); business dates are `YYYY-MM-DD`.
import { z } from 'zod';

const Money = z.string().regex(/^\d{1,16}(\.\d{1,2})?$/, 'Enter an amount like 15000 or 15000.50');
const BusinessDate = z.iso.date();
const Version = z.number().int().min(1);
const I18n = z.object({ en: z.string(), bn: z.string().optional() });
const trimmed = (max: number) => z.string().trim().max(max);
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v === '' ? null : v))
    .nullable()
    .optional();

export const ListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
  q: z.string().trim().max(100).optional(),
});

export const pageOf = <T extends z.ZodType>(item: T) =>
  z.object({
    data: z.array(item),
    meta: z.object({ page: z.number().int(), pageSize: z.number().int(), total: z.number().int() }),
  });

// ------------------------------------------------------------------ clients

export const CLIENT_STATUSES = ['active', 'suspended', 'churned'] as const;

export const ClientContactSchema = z.object({
  name: trimmed(120).min(1),
  role: trimmed(80).optional(),
  email: z.email().max(254).optional().or(z.literal('')),
  phone: trimmed(30).optional(),
});

export const ClientSchema = z.object({
  id: z.uuid(),
  code: z.string(),
  name: z.string(),
  legalName: z.string().nullable(),
  country: z.string(),
  bin: z.string().nullable(),
  tin: z.string().nullable(),
  tradeLicense: z.string().nullable(),
  address: z.string().nullable(),
  contacts: z.array(ClientContactSchema),
  salesOwner: z.string().nullable(),
  notes: z.string().nullable(),
  contractStart: BusinessDate.nullable(),
  contractEnd: BusinessDate.nullable(),
  status: z.enum(CLIENT_STATUSES),
  instanceCount: z.number().int(),
  version: Version,
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Client = z.infer<typeof ClientSchema>;

/** Client fields without defaults (a PATCH must not reset what it doesn't send). */
const ClientFields = z.object({
  code: z
    .string()
    .trim()
    .regex(/^[A-Z0-9][A-Z0-9-]{1,19}$/, 'Use 2–20 capital letters, digits or dashes'),
  name: trimmed(200).min(1),
  legalName: optionalText(200),
  country: z.string().length(2),
  bin: optionalText(30),
  tin: optionalText(30),
  tradeLicense: optionalText(60),
  address: optionalText(500),
  contacts: z.array(ClientContactSchema).max(20),
  salesOwner: optionalText(120),
  notes: optionalText(4000),
  contractStart: BusinessDate.nullable().optional(),
  contractEnd: BusinessDate.nullable().optional(),
  status: z.enum(CLIENT_STATUSES),
});
export const ClientInputSchema = ClientFields.extend({
  country: ClientFields.shape.country.default('BD'),
  contacts: ClientFields.shape.contacts.default([]),
  status: ClientFields.shape.status.default('active'),
});
export type ClientInput = z.input<typeof ClientInputSchema>;
export const ClientUpdateSchema = ClientFields.partial().extend({ version: Version });
export const ClientListQuerySchema = ListQuerySchema.extend({
  status: z.enum(CLIENT_STATUSES).optional(),
});
export const ClientListResponseSchema = pageOf(ClientSchema);
export const ClientResponseSchema = z.object({ client: ClientSchema });

// ---------------------------------------------------------------- instances

export const INSTANCE_KINDS = ['vps', 'saas'] as const;
export const INSTANCE_ENVS = ['prod', 'staging', 'training'] as const;
export const INSTANCE_STATUSES = ['pending', 'active', 'suspended', 'retired'] as const;

export const InstanceSchema = z.object({
  id: z.uuid(),
  clientId: z.uuid(),
  name: z.string(),
  kind: z.enum(INSTANCE_KINDS),
  env: z.enum(INSTANCE_ENVS),
  domain: z.string().nullable(),
  runtimeVersion: z.string().nullable(),
  packageVersion: z.number().int().nullable(),
  channel: z.enum(['stable', 'beta']),
  status: z.enum(INSTANCE_STATUSES),
  installId: z.string().nullable(),
  fingerprintHash: z.string().nullable(),
  lastHeartbeatAt: z.string().nullable(),
  version: Version,
  createdAt: z.string(),
});
export type Instance = z.infer<typeof InstanceSchema>;

const InstanceFields = z.object({
  name: trimmed(120).min(1),
  kind: z.enum(INSTANCE_KINDS),
  env: z.enum(INSTANCE_ENVS),
  domain: z
    .string()
    .trim()
    .toLowerCase()
    .regex(
      /^(?=.{1,253}$)([a-z0-9](-*[a-z0-9])*)(\.[a-z0-9](-*[a-z0-9])*)+$/,
      'Enter a domain like erp.example.com',
    )
    .nullable()
    .optional(),
  channel: z.enum(['stable', 'beta']),
  status: z.enum(INSTANCE_STATUSES),
});
export const InstanceInputSchema = InstanceFields.extend({
  env: InstanceFields.shape.env.default('prod'),
  channel: InstanceFields.shape.channel.default('stable'),
  status: InstanceFields.shape.status.default('pending'),
});
export type InstanceInput = z.input<typeof InstanceInputSchema>;
export const InstanceUpdateSchema = InstanceFields.partial().extend({ version: Version });
export const InstanceListResponseSchema = z.object({ data: z.array(InstanceSchema) });
export const InstanceResponseSchema = z.object({ instance: InstanceSchema, client: ClientSchema });

// ------------------------------------------------------------------ catalog

export const FeatureSelectionSchema = z.object({
  modules: z.array(z.string()).max(100),
  features: z.array(z.string()).max(500),
  disabledItems: z.array(z.string()).max(2000).default([]),
  disabledFeatureData: z.record(z.string(), z.enum(['readonly', 'hidden'])).default({}),
});
export type FeatureSelectionInput = z.input<typeof FeatureSelectionSchema>;

export interface CatalogNodeShape {
  key: string;
  kind: 'module' | 'feature';
  label: { en: string; bn?: string | undefined };
  description?: { en: string; bn?: string | undefined } | undefined;
  module: string;
  parent: string | null;
  alwaysOn: boolean;
  dependsOn: string[];
  optionalDeps: string[];
  conflictsWith: string[];
  priceMonthly: number | null;
  items: { id: string; kind: string; key: string }[];
  children: CatalogNodeShape[];
}

export const CatalogNodeSchema: z.ZodType<CatalogNodeShape> = z.lazy(() =>
  z.object({
    key: z.string(),
    kind: z.enum(['module', 'feature']),
    label: I18n,
    description: I18n.optional(),
    module: z.string(),
    parent: z.string().nullable(),
    alwaysOn: z.boolean(),
    dependsOn: z.array(z.string()),
    optionalDeps: z.array(z.string()),
    conflictsWith: z.array(z.string()),
    priceMonthly: z.number().nullable(),
    items: z.array(z.object({ id: z.string(), kind: z.string(), key: z.string() })),
    children: z.array(CatalogNodeSchema),
  }),
);

export const PresetSchema = z.object({
  key: z.string(),
  kind: z.enum(['edition', 'template']),
  label: I18n,
  selection: FeatureSelectionSchema,
});
export type Preset = z.infer<typeof PresetSchema>;

export const CatalogResponseSchema = z.object({
  tree: z.array(CatalogNodeSchema),
  /** Vendor prices per module/feature (monthly, exact); missing → the manifest default (or 0). */
  prices: z.record(z.string(), Money),
  /** Modules/features the vendor no longer sells (hidden from new selections). */
  inactive: z.array(z.string()),
  presets: z.array(PresetSchema),
  currency: z.literal('BDT'),
});
export type CatalogResponse = z.infer<typeof CatalogResponseSchema>;

export const CatalogPriceInputSchema = z.object({
  priceMonthly: Money.nullable(),
  active: z.boolean(),
});

export const SelectionImpactRequestSchema = z.object({
  selection: FeatureSelectionSchema,
  remove: z.array(z.string()).min(1).max(100),
});
export const SelectionImpactResponseSchema = z.object({
  entities: z.array(z.string()),
  menus: z.array(z.string()),
  reports: z.array(z.string()),
  printTemplates: z.array(z.string()),
  permissions: z.array(z.string()),
  dashboards: z.array(z.string()),
});

// ------------------------------------------------------------ subscriptions

export const SUBSCRIPTION_STATUSES = ['draft', 'active', 'expired', 'cancelled'] as const;
export const EDITIONS = ['starter', 'standard', 'enterprise', 'custom'] as const;

export const SubscriptionSchema = z.object({
  id: z.uuid(),
  clientId: z.uuid(),
  plan: z.enum(EDITIONS),
  startsOn: BusinessDate,
  endsOn: BusinessDate,
  maxUsers: z.number().int(),
  maxCompanies: z.number().int(),
  maxBranches: z.number().int(),
  selection: FeatureSelectionSchema,
  /** Monthly amount charged (may differ from the catalog total: discounts). */
  amount: Money,
  /** The catalog total of the selection when saved. */
  catalogTotal: Money,
  currency: z.literal('BDT'),
  status: z.enum(SUBSCRIPTION_STATUSES),
  notes: z.string().nullable(),
  version: Version,
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Subscription = z.infer<typeof SubscriptionSchema>;

export const SubscriptionInputSchema = z
  .object({
    plan: z.enum(EDITIONS),
    startsOn: BusinessDate,
    endsOn: BusinessDate,
    maxUsers: z.number().int().min(1).max(100_000),
    maxCompanies: z.number().int().min(1).max(1000),
    maxBranches: z.number().int().min(1).max(10_000),
    selection: FeatureSelectionSchema,
    amount: Money,
    status: z.enum(SUBSCRIPTION_STATUSES).default('draft'),
    notes: optionalText(2000),
  })
  .refine((v) => v.endsOn > v.startsOn, {
    path: ['endsOn'],
    message: 'The end date must be after the start date',
  });
export type SubscriptionInput = z.input<typeof SubscriptionInputSchema>;
export const SubscriptionUpdateSchema = z.object({
  version: Version,
  subscription: SubscriptionInputSchema,
});
export const SubscriptionListResponseSchema = z.object({ data: z.array(SubscriptionSchema) });
export const SubscriptionResponseSchema = z.object({ subscription: SubscriptionSchema });

// ------------------------------------------------------------------ licenses

export const LICENSE_STATUSES = ['issued', 'active', 'superseded', 'revoked'] as const;

export const LicenseRecordSchema = z.object({
  id: z.uuid(),
  lid: z.string(),
  instanceId: z.uuid(),
  subscriptionId: z.uuid(),
  kid: z.string(),
  status: z.enum(LICENSE_STATUSES),
  edition: z.string(),
  modules: z.array(z.string()),
  features: z.array(z.string()),
  issuedAt: z.string(),
  expiresAt: z.string(),
  activatedAt: z.string().nullable(),
  installId: z.string().nullable(),
  fingerprint: z.string().nullable(),
  revokedAt: z.string().nullable(),
  revokeReason: z.string().nullable(),
  supersededBy: z.uuid().nullable(),
  /** The signed license (JWS) — what the runtime installs. */
  token: z.string(),
});
export type LicenseRecord = z.infer<typeof LicenseRecordSchema>;

export const IssueLicenseRequestSchema = z.object({
  subscriptionId: z.uuid(),
  expiresOn: BusinessDate.optional(),
  heartbeatIntervalHours: z.number().int().min(1).max(168).default(24),
  graceExpiryDays: z.number().int().min(0).max(60).default(14),
  graceHeartbeatDays: z.number().int().min(0).max(60).default(14),
});
/** The activation key is shown once (only its hash is stored). */
export const IssueLicenseResponseSchema = z.object({
  license: LicenseRecordSchema,
  activationKey: z.string(),
});
export const RevokeLicenseRequestSchema = z.object({ reason: z.string().trim().min(3).max(500) });
export const LicenseListResponseSchema = z.object({ data: z.array(LicenseRecordSchema) });
export const LicenseResponseSchema = z.object({ license: LicenseRecordSchema });

export const ActivationRecordSchema = z.object({
  id: z.uuid(),
  licenseId: z.uuid(),
  fingerprint: z.string(),
  installId: z.string(),
  domain: z.string().nullable(),
  ip: z.string().nullable(),
  result: z.enum([
    'activated',
    'reactivated',
    'refused_mismatch',
    'refused_revoked',
    'refused_key',
  ]),
  at: z.string(),
});
export const HeartbeatRecordSchema = z.object({
  id: z.uuid(),
  at: z.string(),
  version: z.string(),
  packageVersion: z.number().int().nullable(),
  activeUsers: z.number().int(),
  namedUsers: z.number().int(),
  companies: z.number().int(),
  ip: z.string().nullable(),
  status: z.string(),
  signatureOk: z.boolean(),
});
export const ALERT_KINDS = [
  'duplicate_fingerprint',
  'fingerprint_mismatch',
  'revoked_license_used',
  'bad_signature',
  'replay',
  'over_user_limit',
  // Integrity self-check failed on the runtime (05 §6, P9-02), reported in heartbeats
  'integrity_failed',
  // An update failed and was rolled back (10 §5, P9-06), reported by the agent
  'update_failed',
  // Monitoring rules (04 §6, P3-14)
  'heartbeat_missing',
  'heartbeat_missing_long',
  'version_drift',
  'disk_low',
  'backup_failed',
] as const;
export const ALERT_SEVERITIES = ['info', 'warning', 'critical'] as const;
export const AlertSchema = z.object({
  id: z.uuid(),
  instanceId: z.uuid().nullable(),
  licenseId: z.uuid().nullable(),
  kind: z.enum(ALERT_KINDS),
  severity: z.enum(ALERT_SEVERITIES),
  details: z.record(z.string(), z.unknown()),
  createdAt: z.string(),
  resolvedAt: z.string().nullable(),
});
export type Alert = z.infer<typeof AlertSchema>;
/** One update attempt of an instance, as its agent reported it (10 §5, P9-06). */
export const InstanceUpdateRecordSchema = z.object({
  id: z.uuid(),
  fromVersion: z.string().nullable(),
  toVersion: z.string(),
  /** applied | rolled_back | failed (rolled back, and the rollback itself had problems) */
  status: z.enum(['applied', 'rolled_back', 'failed']),
  error: z.string().nullable(),
  backupId: z.string().nullable(),
  at: z.string(),
});
export type InstanceUpdateRecord = z.infer<typeof InstanceUpdateRecordSchema>;
export const InstanceActivityResponseSchema = z.object({
  activations: z.array(ActivationRecordSchema),
  heartbeats: z.array(HeartbeatRecordSchema),
  alerts: z.array(AlertSchema),
  updates: z.array(InstanceUpdateRecordSchema),
});
export type InstanceActivity = z.infer<typeof InstanceActivityResponseSchema>;

// ------------------------------------------------------------------ signing keys

export const SigningKeySchema = z.object({
  purpose: z.string(),
  kid: z.string(),
  active: z.boolean(),
  publicKey: z.string(),
});
export const SigningKeysResponseSchema = z.object({ keys: z.array(SigningKeySchema) });

// ------------------------------------------------------------------ registry access (P9-04)

/** `instance` pulls that client's images; `publisher` (CI) pushes releases. */
export const REGISTRY_TOKEN_KINDS = ['instance', 'publisher'] as const;
export const RegistryTokenSchema = z.object({
  id: z.uuid(),
  kind: z.enum(REGISTRY_TOKEN_KINDS),
  instanceId: z.uuid().nullable(),
  label: z.string(),
  /** The first characters, to tell tokens apart; the token itself is shown once. */
  prefix: z.string(),
  lastUsedAt: z.string().nullable(),
  revokedAt: z.string().nullable(),
  revokeReason: z.string().nullable(),
  createdAt: z.string(),
});
export type RegistryToken = z.infer<typeof RegistryTokenSchema>;
export const IssueRegistryTokenRequestSchema = z.object({
  label: z.string().trim().min(1).max(100),
});
/** The token is shown once (only its hash is stored); the install puts it in REGISTRY_TOKEN. */
export const IssueRegistryTokenResponseSchema = z.object({
  registryToken: RegistryTokenSchema,
  token: z.string(),
  /** The user name `docker login` takes with that token. */
  username: z.string(),
});
export const RevokeRegistryTokenRequestSchema = z.object({
  reason: z.string().trim().min(3).max(500),
});
export const RegistryTokenListResponseSchema = z.object({ data: z.array(RegistryTokenSchema) });
export const RegistryTokenResponseSchema = z.object({ registryToken: RegistryTokenSchema });
