// Mocked console data for E2E: clients, instances, a small catalog (built with the real
// @nexus/core-metadata tree and price rules), subscriptions and licenses. The real API is covered
// by apps/control-api/test/api/{clients,licensing}.test.ts.
import type {
  CatalogResponse,
  Client,
  Instance,
  LicenseRecord,
  Subscription,
} from '@nexus/control-contracts';
import {
  defineModule,
  featureTree,
  removalImpact,
  selectionFrom,
  selectionPrice,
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
  readonly bodies: Record<string, unknown[]> = {};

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
      return this.json(route, 200, { activations: [], heartbeats: [], alerts: [] });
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
    if (key === 'GET /alerts') return this.json(route, 200, { data: [] });
    return null;
  }
}
