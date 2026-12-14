// Mocked console data for E2E: clients, instances, a small catalog (built with the real
// @nexus/core-metadata tree and price rules), subscriptions and licenses. The real API is covered
// by apps/control-api/test/api/{clients,licensing}.test.ts.
import type {
  CatalogResponse,
  Client,
  Instance,
  LicenseRecord,
  Subscription,
  SupportFeedbackItem,
} from '@nexus/control-contracts';
import {
  defineModule,
  featureTree,
  mergeMetadata,
  OverlayPackageSchema,
  removalImpact,
  resolveModules,
  selectionFrom,
  selectionPrice,
  selectionToEnabled,
  studioChecks,
  touchedObjects,
} from '@nexus/core-metadata';
import type { Route } from '@playwright/test';

const t = (en: string, bn: string) => ({ en, bn });
const NOW = '2026-12-05T06:00:00.000Z';

export const MANIFESTS = [
  defineModule({
    key: 'core_admin',
    permissionPrefix: 'core',
    label: t('Core & administration', 'মূল ও প্রশাসন'),
    alwaysOn: true,
  }),
  defineModule({
    key: 'accounting',
    permissionPrefix: 'acc',
    label: t('Accounting', 'হিসাব'),
    dependsOn: ['core_admin'],
    permissions: [{ key: 'acc.voucher.read', label: t('Vouchers', 'ভাউচার') }],
  }),
  defineModule({
    key: 'hr_payroll',
    permissionPrefix: 'hr',
    label: t('HR & payroll', 'মানবসম্পদ ও বেতন'),
    dependsOn: ['core_admin', 'accounting'],
    permissions: [
      { key: 'hr.employee.read', label: t('Employees', 'কর্মী') },
      { key: 'hr.pf.read', label: t('PF', 'পিএফ') },
    ],
    metadata: {
      entities: [
        {
          key: 'hr_payroll.employee',
          module: 'hr_payroll',
          table: 'hr_employees',
          label: t('Employee', 'কর্মী'),
          labelPlural: t('Employees', 'কর্মীবৃন্দ'),
          scope: 'company',
          kind: 'master',
          titleField: 'full_name',
          permissionsKey: 'hr.employee',
          fields: [
            {
              key: 'full_name',
              type: 'text',
              storage: 'column',
              required: true,
              label: t('Name', 'নাম'),
            },
            { key: 'phone', type: 'phone', storage: 'column', label: t('Phone', 'ফোন') },
            {
              key: 'status',
              type: 'select',
              storage: 'column',
              label: t('Status', 'অবস্থা'),
              options: [
                { value: 'active', label: t('Active', 'সক্রিয়') },
                { value: 'left', label: t('Left', 'চলে গেছেন') },
              ],
            },
          ],
        },
      ],
      forms: [
        {
          key: 'employee.default',
          entity: 'hr_payroll.employee',
          label: t('Employee', 'কর্মী'),
          mode: ['create', 'edit', 'view'],
          layout: {
            tabs: [
              {
                key: 'main',
                label: t('Employee', 'কর্মী'),
                sections: [
                  {
                    key: 'basic',
                    label: t('Basic', 'মৌলিক'),
                    columns: 2,
                    items: [{ field: 'full_name' }],
                  },
                  {
                    key: 'contact',
                    label: t('Contact', 'যোগাযোগ'),
                    columns: 2,
                    items: [{ field: 'phone' }, { field: 'status' }],
                  },
                ],
              },
            ],
          },
        },
      ],
      reports: [
        {
          key: 'hr.employee_list',
          label: t('Employee list', 'কর্মী তালিকা'),
          category: 'hr',
          source: { entity: 'hr_payroll.employee' },
          columns: [{ key: 'name', expr: 'full_name', label: t('Name', 'নাম') }],
        },
      ],
      settings: [
        {
          key: 'hr_payroll.grace_days',
          type: 'int',
          label: t('Late grace (minutes)', 'দেরির ছাড় (মিনিট)'),
          default: 10,
          min: 0,
          max: 120,
        },
      ],
    },
    components: [
      { key: 'hr.SalaryCard', label: t('Salary card', 'বেতন কার্ড'), entity: 'hr_payroll.employee' },
    ],
    hooks: [
      {
        key: 'hr_payroll.employee.onboard',
        label: t('Onboard', 'অনবোর্ড'),
        entity: 'hr_payroll.employee',
      },
    ],
    features: [
      { key: 'hr_payroll.attendance', label: t('Attendance', 'হাজিরা') },
      { key: 'hr_payroll.payroll', label: t('Payroll', 'বেতন'), pricing: { monthly: 1500 } },
      {
        key: 'hr_payroll.payroll.pf',
        label: t('Provident fund', 'প্রভিডেন্ট ফান্ড'),
        pricing: { monthly: 500 },
        owns: { permissions: ['hr.pf.*'], reports: [] },
      },
    ],
  }),
];
const tree = featureTree(MANIFESTS);

export const CLIENT_ID = '0190f5a2-0000-7000-8000-0000000000c1';
export const INSTANCE_ID = '0190f5a2-0000-7000-8000-0000000000d1';

function baseClient(): Client {
  return {
    id: CLIENT_ID,
    code: 'ABC',
    name: 'ABC Properties',
    legalName: 'ABC Properties Ltd.',
    country: 'BD',
    bin: null,
    tin: null,
    tradeLicense: null,
    address: null,
    contacts: [],
    salesOwner: null,
    notes: null,
    contractStart: null,
    contractEnd: '2027-11-30',
    status: 'active',
    instanceCount: 1,
    version: 1,
    createdAt: NOW,
    updatedAt: NOW,
  };
}

export class MockConsole {
  clients: Client[] = [];
  instances: Instance[] = [];
  subscriptions: Subscription[] = [];
  licenses: LicenseRecord[] = [];
  /** Registry pull tokens of the instance (P9-04). */
  registryTokens: Record<string, unknown>[] = [];
  readonly bodies: Record<string, unknown[]> = {};
  /** Studio draft and published packages (P3-08/P3-12). */
  draft: { operations: Record<string, unknown>[]; version: number } = {
    operations: [],
    version: 0,
  };
  packages: {
    id: string;
    version: number;
    operations: Record<string, unknown>[];
    notes: string | null;
  }[] = [];

  catalog(): CatalogResponse {
    return {
      tree,
      prices: { hr_payroll: '2500.00' },
      inactive: [],
      presets: [
        {
          key: 'starter',
          kind: 'edition',
          label: t('Starter', 'স্টার্টার'),
          selection: selectionFrom(tree, ['accounting']),
        },
        {
          key: 'enterprise',
          kind: 'edition',
          label: t('Enterprise', 'এন্টারপ্রাইজ'),
          selection: selectionFrom(tree, ['hr_payroll.attendance', 'hr_payroll.payroll.pf']),
        },
      ],
      currency: 'BDT',
    };
  }

  /** A client with one instance and one active subscription, ready for licenses. */
  seedClient() {
    const client = baseClient();
    this.clients = [client];
    this.instances = [
      {
        id: INSTANCE_ID,
        clientId: CLIENT_ID,
        name: 'Production',
        kind: 'vps',
        env: 'prod',
        domain: 'erp.abc.test',
        runtimeVersion: null,
        packageVersion: null,
        channel: 'stable',
        status: 'pending',
        installId: null,
        fingerprintHash: null,
        lastHeartbeatAt: null,
        version: 1,
        createdAt: NOW,
      },
    ];
    this.subscriptions = [
      this.subscription(
        '0190f5a2-0000-7000-8000-0000000000e1',
        selectionFrom(tree, ['hr_payroll.attendance']),
        'active',
      ),
    ];
  }

  private subscription(
    id: string,
    selection: Subscription['selection'],
    status: Subscription['status'],
  ): Subscription {
    return {
      id,
      clientId: CLIENT_ID,
      plan: 'standard',
      startsOn: '2026-12-01',
      endsOn: '2027-11-30',
      maxUsers: 50,
      maxCompanies: 3,
      maxBranches: 10,
      selection,
      amount: '20000.00',
      catalogTotal: selectionPrice(tree, selection, { hr_payroll: '2500.00' }),
      currency: 'BDT',
      status,
      notes: null,
      version: 1,
      createdAt: NOW,
      updatedAt: NOW,
    };
  }

  private packageView(p: {
    id: string;
    version: number;
    operations: unknown[];
    notes: string | null;
  }) {
    return {
      id: p.id,
      version: p.version,
      hash: `sha256:${'0'.repeat(64)}`,
      kid: 'package-20261205-a1b2c3',
      requiresRuntime: '>=1.0.0 <2.0.0',
      notes: p.notes,
      status: 'published',
      rollbackOf: null,
      operations: p.operations.length,
      report: null,
      publishedAt: NOW,
      appliedAt: null,
    };
  }

  /** Support inbox (P9-13): feedback forwarded by installations. */
  support: SupportFeedbackItem[] = [
    {
      id: '0190f5a2-0000-7000-8000-0000000009f1',
      client: { id: '0190f5a2-0000-7000-8000-0000000000c1', name: 'ABC Properties' },
      instance: { id: '0190f5a2-0000-7000-8000-0000000000d1', name: 'Production' },
      kind: 'problem',
      message: 'রসিদের শেষ লাইন প্রিন্টে কাটা যায়',
      page: '/collections/receipts',
      locale: 'bn',
      runtimeVersion: '1.0.0',
      userName: 'Salma Akter',
      hasScreenshot: true,
      sentAt: NOW,
      receivedAt: NOW,
      status: 'new',
    },
    {
      id: '0190f5a2-0000-7000-8000-0000000009f2',
      client: { id: '0190f5a2-0000-7000-8000-0000000000c1', name: 'ABC Properties' },
      instance: { id: '0190f5a2-0000-7000-8000-0000000000d1', name: 'Production' },
      kind: 'idea',
      message: 'Filter approvals by project',
      page: '/approvals',
      locale: 'en',
      runtimeVersion: '1.0.0',
      userName: 'Rahim Uddin',
      hasScreenshot: false,
      sentAt: NOW,
      receivedAt: NOW,
      status: 'done',
    },
  ];
  releases: Record<string, unknown>[] = [
    {
      id: '0190f5a2-0000-7000-8000-0000000007a1',
      version: '1.0.0',
      channel: 'stable',
      changelog: 'First release',
      imageDigests: {},
      minDbVersion: null,
      manifestHash: 'a'.repeat(64),
      modules: [{ key: 'core_admin', version: '1.0.0' }],
      kid: 'release-20261201-a1b2c3',
      status: 'published',
      releasedAt: NOW,
      yankedReason: null,
      instances: 1,
      createdAt: NOW,
    },
  ];

  monitoring() {
    const alert = {
      id: '0190f5a2-0000-7000-8000-0000000008a1',
      instanceId: INSTANCE_ID,
      licenseId: null,
      kind: 'heartbeat_missing',
      severity: 'warning',
      details: { hours: 50 },
      createdAt: NOW,
      resolvedAt: null,
    };
    return {
      latestStable: '1.0.0',
      counts: {
        instances: 1,
        healthy: 0,
        heartbeatMissing: 1,
        outdated: 0,
        openAlerts: 1,
        critical: 0,
      },
      instances: [
        {
          id: INSTANCE_ID,
          name: 'Production',
          clientId: CLIENT_ID,
          clientName: 'ABC Properties',
          env: 'prod',
          status: 'active',
          channel: 'stable',
          runtimeVersion: '1.0.0',
          packageVersion: null,
          lastHeartbeatAt: '2026-12-03T04:00:00.000Z',
          heartbeat: 'missing',
          namedUsers: 12,
          userLimit: 50,
          diskFreePct: 42.5,
          dbSizeMb: 512,
          errors24h: 0,
          backupOk: true,
          versionsBehind: 0,
          openAlerts: 1,
        },
      ],
      alerts: [alert],
      evaluatedAt: NOW,
    };
  }

  studioContext() {
    const selection = this.subscriptions.find((s) => s.status === 'active')!.selection;
    const modules = resolveModules(MANIFESTS, selectionToEnabled(selection));
    const base = modules.baseMetadata();
    // Like the server: parse the overlay (applies defaults), merge, then the Studio checks.
    const shape = OverlayPackageSchema.safeParse({
      packageVersion: this.packages.length + 1,
      requiresRuntime: '>=1.0.0 <2.0.0',
      operations: this.draft.operations,
    });
    const merged = shape.success
      ? mergeMetadata(base, shape.data, { modules })
      : {
          ...mergeMetadata(base, null, { modules }),
          errors: shape.error.issues.map((i) => ({
            level: 'error' as const,
            op: typeof i.path[1] === 'number' ? i.path[1] : undefined,
            path: i.path.join('.'),
            code: 'invalid' as const,
            message: i.message,
          })),
        };
    const extra =
      shape.success && !merged.errors.length
        ? studioChecks(merged.metadata, {
            codeRefs: modules.codeRefs(),
            touched: touchedObjects(this.draft.operations),
          })
        : [];
    const last = this.packages.at(-1);
    return {
      instance: this.instances[0],
      client: this.clients[0],
      runtimeVersion: '1.0.0',
      requiresRuntime: '>=1.0.0 <2.0.0',
      selectionSource: 'subscription',
      selection,
      baseEntities: base.entities,
      effectiveEntities: merged.metadata.entities,
      base: { ...base, owners: {} },
      codeRefs: modules.codeRefs(),
      permissions: modules
        .catalog()
        .entries.map((e) => ({ key: e.key, label: e.label, module: e.module })),
      draft: {
        operations: this.draft.operations,
        version: this.draft.version,
        updatedAt: this.draft.version ? NOW : null,
      },
      issues: [...merged.errors, ...merged.warnings, ...extra].map((i) => ({
        level: i.level,
        ...(i.op !== undefined ? { op: i.op } : {}),
        path: i.path,
        code: i.code,
        message: i.message,
      })),
      published: last ? this.packageView(last) : null,
    };
  }

  private async json(route: Route, status: number, body: unknown): Promise<true> {
    await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    return true;
  }

  async handle(
    route: Route,
    method: string,
    path: string,
    body: Record<string, unknown>,
    query: URLSearchParams,
  ): Promise<true | null> {
    const key = `${method} ${path}`;
    if (method !== 'GET') (this.bodies[key] ??= []).push(body);
    if (key === 'GET /clients') {
      const q = (query.get('q') ?? '').toLowerCase();
      const data = this.clients.filter(
        (c) => !q || c.name.toLowerCase().includes(q) || c.code.toLowerCase().includes(q),
      );
      return this.json(route, 200, { data, meta: { page: 1, pageSize: 25, total: data.length } });
    }
    if (key === 'POST /clients') {
      const client: Client = {
        ...baseClient(),
        ...(body as Partial<Client>),
        id: CLIENT_ID,
        instanceCount: 0,
        version: 1,
        legalName: (body['legalName'] as string) || null,
        contractEnd: null,
      };
      this.clients = [client];
      return this.json(route, 201, { client });
    }
    if (key === `GET /clients/${CLIENT_ID}`)
      return this.json(route, 200, { client: this.clients[0] });
    if (key === `GET /clients/${CLIENT_ID}/instances`)
      return this.json(route, 200, { data: this.instances });
    if (key === `GET /clients/${CLIENT_ID}/subscriptions`)
      return this.json(route, 200, { data: this.subscriptions });
    if (key === 'GET /catalog') return this.json(route, 200, this.catalog());
    if (key === 'POST /catalog/impact')
      return this.json(route, 200, removalImpact(MANIFESTS, body['remove'] as string[]));
    if (key === `POST /clients/${CLIENT_ID}/subscriptions`) {
      const sub = this.subscription(
        '0190f5a2-0000-7000-8000-0000000000e2',
        body['selection'] as Subscription['selection'],
        body['status'] as Subscription['status'],
      );
      this.subscriptions.push(sub);
      return this.json(route, 201, { subscription: sub });
    }
    const subMatch = /^\/subscriptions\/([0-9a-f-]{36})$/.exec(path);
    if (subMatch && method === 'GET')
      return this.json(route, 200, {
        subscription: this.subscriptions.find((s) => s.id === subMatch[1]),
      });
    if (key === `GET /instances/${INSTANCE_ID}`)
      return this.json(route, 200, { instance: this.instances[0], client: this.clients[0] });
    if (key === `GET /instances/${INSTANCE_ID}/licenses`)
      return this.json(route, 200, { data: this.licenses });
    if (key === `GET /instances/${INSTANCE_ID}/activity`)
      return this.json(route, 200, {
        activations: [],
        heartbeats: [],
        alerts: [],
        // Runtime updates (P9-06): one rolled back, then the fixed release applied.
        updates: [
          {
            id: '0190f5a2-0000-7000-8000-0000000000a2',
            fromVersion: '1.0.0',
            toVersion: '1.0.1',
            status: 'applied',
            error: null,
            backupId: 'pre-update-20261212-0300',
            at: NOW,
          },
          {
            id: '0190f5a2-0000-7000-8000-0000000000a1',
            fromVersion: '1.0.0',
            toVersion: '1.0.1',
            status: 'rolled_back',
            error: 'erp-api did not become healthy within 120 s',
            backupId: 'pre-update-20261211-0300',
            at: NOW,
          },
        ],
      });
    if (key === `POST /instances/${INSTANCE_ID}/licenses`) {
      const sub = this.subscriptions.find((s) => s.id === body['subscriptionId'])!;
      const license: LicenseRecord = {
        id: '0190f5a2-0000-7000-8000-0000000000f1',
        lid: 'lic_0123456789abcdef0123456789abcdef',
        instanceId: INSTANCE_ID,
        subscriptionId: sub.id,
        kid: 'license-20261205-a1b2c3',
        status: 'issued',
        edition: sub.plan,
        modules: sub.selection.modules,
        features: sub.selection.features,
        issuedAt: NOW,
        expiresAt: '2027-11-30T18:00:00.000Z',
        activatedAt: null,
        installId: null,
        fingerprint: null,
        revokedAt: null,
        revokeReason: null,
        supersededBy: null,
        token: 'header.payload.signature',
      };
      this.licenses = [license];
      return this.json(route, 201, { license, activationKey: 'NX-ABCDE-FGHJK-LMNPQ-RSTUV-WXYZ2' });
    }
    const revoke = /^\/licenses\/([0-9a-f-]{36})\/revoke$/.exec(path);
    if (revoke) {
      this.licenses = this.licenses.map((l) =>
        l.id === revoke[1]
          ? { ...l, status: 'revoked', revokedAt: NOW, revokeReason: body['reason'] as string }
          : l,
      );
      return this.json(route, 200, { license: this.licenses[0] });
    }
    // The publisher's own tokens (releases page, cp.release.write): none in the mock.
    if (key === 'GET /registry-tokens') return this.json(route, 200, { data: [] });
    if (key === `GET /instances/${INSTANCE_ID}/registry-tokens`)
      return this.json(route, 200, { data: this.registryTokens });
    if (key === `POST /instances/${INSTANCE_ID}/registry-tokens`) {
      const registryToken = {
        id: '0190f5a2-0000-7000-8000-0000000000f7',
        kind: 'instance',
        instanceId: INSTANCE_ID,
        label: body['label'] as string,
        prefix: 'nxr_AbCdEf',
        lastUsedAt: null,
        revokedAt: null,
        revokeReason: null,
        createdAt: NOW,
      };
      this.registryTokens = [registryToken];
      return this.json(route, 201, {
        registryToken,
        token: 'nxr_AbCdEfGhIjKlMnOpQrStUvWxYz0123456789abcdefg',
        username: `instance-${INSTANCE_ID}`,
      });
    }
    const revokeToken = /^\/registry-tokens\/([0-9a-f-]{36})\/revoke$/.exec(path);
    if (revokeToken) {
      this.registryTokens = this.registryTokens.map((r) =>
        r['id'] === revokeToken[1] ? { ...r, revokedAt: NOW, revokeReason: body['reason'] } : r,
      );
      return this.json(route, 200, { registryToken: this.registryTokens[0] });
    }
    if (key === 'GET /alerts') return this.json(route, 200, { data: [] });
    if (key === 'GET /studio/templates')
      return this.json(route, 200, {
        data: [
          {
            id: null,
            key: 'plot_developer_bd',
            name: 'Plot Developer BD',
            description: 'Land plots in blocks sold by the katha.',
            nameBn: 'প্লট ডেভেলপার (বাংলাদেশ)',
            descriptionBn: 'ব্লকে কাঠা হিসেবে বিক্রি হওয়া প্লট।',
            builtIn: true,
            preset: 'plot_developer',
            operations: 1,
            updatedAt: NOW,
          },
        ],
      });
    if (key === `POST /studio/${INSTANCE_ID}/apply-template`) {
      // Built-in template (P9-10): one setting, appended to the draft.
      this.draft = {
        operations: [
          ...this.draft.operations,
          { op: 'setSetting', key: 'real_estate.hold_hours', value: 72 },
        ],
        version: this.draft.version + 1,
      };
      return this.json(route, 200, this.studioContext());
    }
    if (key === `GET /studio/${INSTANCE_ID}`) return this.json(route, 200, this.studioContext());
    if (key === `PUT /studio/${INSTANCE_ID}/draft`) {
      if (body['version'] !== this.draft.version) {
        return this.json(route, 409, {
          error: { code: 'VERSION_CONFLICT', message: 'stale', requestId: 'req_e2e' },
        });
      }
      this.draft = {
        operations: body['operations'] as Record<string, unknown>[],
        version: this.draft.version + 1,
      };
      return this.json(route, 200, this.studioContext());
    }
    if (key === `GET /studio/${INSTANCE_ID}/diff`) {
      const before = (this.packages.at(-1)?.operations ?? []).map((o) => JSON.stringify(o));
      const lines = this.draft.operations
        .filter((o) => !before.includes(JSON.stringify(o)))
        .map((o) => ({
          kind: 'added',
          op: String(o['op']),
          target: `${String(o['entity'] && typeof o['entity'] === 'object' ? (o['entity'] as { key: string }).key : o['entity'])}${o['field'] && typeof o['field'] === 'object' ? `.${(o['field'] as { key: string }).key}` : ''}`,
        }));
      return this.json(route, 200, {
        publishedVersion: this.packages.at(-1)?.version ?? null,
        added: lines.length,
        removed: 0,
        lines,
      });
    }
    if (key === `GET /studio/${INSTANCE_ID}/packages`)
      return this.json(route, 200, {
        data: [...this.packages].reverse().map((p) => this.packageView(p)),
      });
    if (key === `POST /studio/${INSTANCE_ID}/print-preview`) {
      const tpl = body['template'] as { html: string };
      const bad = /<\s*script/i.test(tpl.html);
      return this.json(route, 200, {
        html: bad
          ? null
          : `<!doctype html><html lang="${String(body['locale'])}"><body>${tpl.html}</body></html>`,
        issues: bad
          ? [
              {
                level: 'error',
                part: 'html',
                line: 1,
                column: 1,
                code: 'script',
                message: "Templates can't run scripts or load external resources",
              },
            ]
          : [],
        paper: { widthMm: 210, heightMm: 297 },
        variables: [
          { path: 'full_name', type: 'text', sample: 'Rupa Akter' },
          { path: 'phone', type: 'phone', sample: '01711000000' },
        ],
      });
    }
    if (key === `POST /studio/${INSTANCE_ID}/report-preview`) {
      const report = body['report'] as {
        columns: { key: string; label: unknown; format?: string }[];
      };
      return this.json(route, 200, {
        columns: report.columns.map((c) => ({
          key: c.key,
          label: c.label,
          format: c.format ?? null,
        })),
        rows: [
          Object.fromEntries(report.columns.map((c, i) => [c.key, i === 0 ? 'Rupa Akter' : '1'])),
        ],
        totals: {},
        truncated: false,
        sql: 'select "t"."full_name" as "name" from "hr_employees" "t" where "t"."tenant_id" = $1',
        errors: [],
      });
    }
    if (key === 'GET /support/feedback') {
      const status = query.get('status');
      const items = this.support.filter((f) => !status || f.status === status);
      return this.json(route, 200, {
        items,
        meta: {
          page: 1,
          pageSize: 25,
          total: items.length,
          unread: this.support.filter((f) => f.status === 'new').length,
        },
      });
    }
    if (/^GET \/support\/feedback\/[^/]+\/screenshot$/.test(key)) {
      await route.fulfill({
        status: 200,
        contentType: 'image/png',
        body: Buffer.from(
          'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
          'base64',
        ),
      });
      return true;
    }
    const mark = /^PATCH \/support\/feedback\/([^/]+)$/.exec(key);
    if (mark) {
      const item = this.support.find((f) => f.id === mark[1]);
      if (item) item.status = body['status'] as SupportFeedbackItem['status'];
      await route.fulfill({ status: 204 });
      return true;
    }
    if (key === 'GET /monitoring') return this.json(route, 200, this.monitoring());
    if (key === 'POST /monitoring/evaluate')
      return this.json(route, 200, { opened: 1, resolved: 0, evaluatedAt: NOW });
    if (key === 'GET /releases') return this.json(route, 200, { data: this.releases });
    if (key === 'POST /releases') {
      const r = {
        ...this.releases[0]!,
        id: '0190f5a2-0000-7000-8000-0000000007a2',
        version: body['version'] as string,
        status: 'draft',
        changelog: body['changelog'] as string,
        releasedAt: null,
        kid: null,
        instances: 0,
      };
      this.releases.unshift(r);
      return this.json(route, 201, { release: r });
    }
    const pub = /^POST \/releases\/([^/]+)\/publish$/.exec(key);
    if (pub) {
      this.releases = this.releases.map((r) =>
        r.id === pub[1]
          ? { ...r, status: 'published', releasedAt: NOW, kid: 'release-20261205-a1b2c3' }
          : r,
      );
      return this.json(route, 200, { release: this.releases.find((r) => r.id === pub[1]) });
    }
    if (key === `POST /studio/${INSTANCE_ID}/publish`) {
      const pkg = {
        id: `0190f5a2-0000-7000-8000-00000000099${this.packages.length + 1}`,
        version: this.packages.length + 1,
        operations: this.draft.operations,
        notes: (body['notes'] as string | undefined) ?? null,
      };
      this.packages.push(pkg);
      return this.json(route, 201, { package: this.packageView(pkg) });
    }
    return null;
  }
}
